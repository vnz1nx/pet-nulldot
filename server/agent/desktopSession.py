import json
import os
import sys
from collections import deque

import gi

gi.require_version('Atspi', '2.0')
from gi.repository import Atspi, Gio, GLib


WINDOW_ROLES = {Atspi.Role.FRAME, Atspi.Role.WINDOW, Atspi.Role.DIALOG}
EXCLUDED_APPS = {'gnome-shell', 'mutter-x11-frames', 'gjs'}
BUTTON_ROLES = {
    'button', 'push button', 'toggle button', 'check box', 'radio button',
    'menu', 'menu item', 'check menu item', 'radio menu item', 'page tab',
    'combo box', 'link', 'list item', 'tree item', 'table cell', 'switch',
}
CLICK_ACTIONS = {'click', 'press', 'activate', 'toggle', 'select', 'expand', 'show menu', 'menu.popup'}


def children(node, limit):
    for index in range(min(node.get_child_count(), limit)):
        try:
            child = node.get_child_at_index(index)
            if child:
                yield child
        except GLib.Error:
            continue


def executable(pid):
    try:
        return os.path.basename(os.readlink(f'/proc/{pid}/exe'))
    except OSError:
        return ''


def bounds(node):
    component = node.get_component_iface()
    if not component:
        return None
    rect = component.get_extents(Atspi.CoordType.SCREEN)
    if rect.width > 0 and rect.height > 0:
        return {'x': rect.x, 'y': rect.y, 'width': rect.width, 'height': rect.height}
    return None


def accessibility_available():
    try:
        connection = Gio.bus_get_sync(Gio.BusType.SESSION, None)
        reply = connection.call_sync('org.a11y.Bus', '/org/a11y/bus', 'org.a11y.Bus', 'GetAddress',
                                     None, GLib.VariantType.new('(s)'), Gio.DBusCallFlags.NONE, 700, None)
        address = reply.unpack()[0]
        if address.startswith('unix:path='):
            socket_path = GLib.uri_unescape_string(address[10:].split(',', 1)[0], None)
            return bool(socket_path and os.path.exists(socket_path))
        return bool(address)
    except GLib.Error:
        return False


def atspi_windows(own_pid):
    if not accessibility_available():
        return []
    desktop = Atspi.get_desktop(0)
    if not desktop:
        return []
    windows = []
    for app in children(desktop, 64):
        try:
            name = app.get_name() or ''
            pid = app.get_process_id()
            if pid == own_pid or name in EXCLUDED_APPS:
                continue
            for node in children(app, 32):
                if node.get_role() not in WINDOW_ROLES:
                    continue
                state = node.get_state_set()
                if state.contains(Atspi.StateType.DEFUNCT):
                    continue
                title = node.get_name() or name
                windows.append({
                    'id': f'a:{pid}:{node.path}', 'app': name, 'title': title[:220],
                    'pid': pid, 'executable': executable(pid),
                    'visible': state.contains(Atspi.StateType.SHOWING),
                    'active': state.contains(Atspi.StateType.ACTIVE), 'node': node,
                })
        except GLib.Error:
            continue
    return list({window['id']: window for window in windows}.values())


def x11_windows(own_pid):
    try:
        os.environ['GDK_BACKEND'] = 'x11'
        gi.require_version('Gdk', '3.0')
        gi.require_version('Wnck', '3.0')
        from gi.repository import Gdk, Wnck
        Gdk.set_allowed_backends('x11')
        if not Gdk.init_check([])[0]:
            return []
        screen = Wnck.Screen.get_default()
        if not screen:
            return []
        screen.force_update()
        windows = []
        for node in screen.get_windows():
            pid = node.get_pid()
            if pid == own_pid or node.is_skip_tasklist():
                continue
            title = (node.get_name() or '')[:220]
            windows.append({
                'id': f'x:{node.get_xid()}:{pid}', 'app': node.get_class_group_name() or '',
                'title': title, 'pid': pid, 'executable': executable(pid),
                'visible': not node.is_minimized(), 'active': node.is_active(), 'x11': node,
            })
        return windows
    except (AttributeError, ImportError, ValueError, GLib.Error):
        return []


def list_windows(own_pid):
    accessible = atspi_windows(own_pid)
    remaining = []
    for window in x11_windows(own_pid):
        matches = [other for other in accessible if other['pid'] == window['pid'] and other['title'] == window['title']]
        if len(matches) == 1:
            matches[0]['x11'] = window['x11']
        else:
            remaining.append(window)
    return accessible + remaining


def public_window(window):
    return {key: value for key, value in window.items() if key not in ('node', 'x11')}


def actions(node):
    control = node.get_action_iface()
    return control, [control.get_action_name(index) or '' for index in range(control.get_n_actions())] if control else []


def controls(window):
    if 'node' not in window:
        return []
    pending = deque([(window['node'], 0)])
    result = []
    visited = 0
    while pending and visited < 300 and len(result) < 100:
        node, depth = pending.popleft()
        visited += 1
        try:
            state = node.get_state_set()
            if state.contains(Atspi.StateType.DEFUNCT):
                continue
            role = node.get_role_name()
            name = (node.get_name() or '').strip()[:180]
            showing = state.contains(Atspi.StateType.SHOWING)
            enabled = state.contains(Atspi.StateType.ENABLED) or state.contains(Atspi.StateType.SENSITIVE)
            editable = (role != 'password text' and state.contains(Atspi.StateType.EDITABLE)
                        and bool(node.get_editable_text_iface()))
            _, commands = actions(node) if role in BUTTON_ROLES else (None, [])
            clickable = any(command.lower() in CLICK_ACTIONS for command in commands)
            if showing and role != 'password text' and (editable or clickable or (name and role in {'label', 'heading', 'static'})):
                result.append({
                    'id': node.path, 'label': name or ('Campo de texto' if editable else role),
                    'role': role, 'clickable': clickable and enabled, 'editable': editable and enabled,
                    'focused': state.contains(Atspi.StateType.FOCUSED), 'node': node,
                })
            if depth < 18:
                pending.extend((child, depth + 1) for child in children(node, 55))
        except GLib.Error:
            continue
    return result


def apply_action(window, command):
    operation = command['op']
    if operation == 'close':
        if 'node' in window:
            interface, names = actions(window['node'])
            for index, name in enumerate(names):
                if name in ('close', 'window.close'):
                    return {'performed': interface.do_action(index)}
        if 'x11' in window:
            window['x11'].close(0)
            return {'performed': True}
        return {'performed': False}
    if operation == 'focus':
        if window['active']:
            return {'performed': True}
        if 'x11' in window:
            window['x11'].activate(0)
        elif 'node' in window:
            component = window['node'].get_component_iface()
            if component:
                component.grab_focus()
        return {'performed': True}
    if operation == 'point':
        rect = bounds(window['node']) if 'node' in window else None
        if 'x11' in window:
            x, y, width, height = window['x11'].get_geometry()
            rect = {'x': x, 'y': y, 'width': width, 'height': height}
        valid = bool(window['active'] and rect
                     and rect['x'] <= command['x'] < rect['x'] + rect['width']
                     and rect['y'] <= command['y'] < rect['y'] + rect['height'])
        return {'performed': valid}

    target = next((control for control in controls(window) if control['id'] == command.get('controlId')), None)
    if not target or target['label'] != command.get('label'):
        return {'performed': False, 'message': 'O controle mudou. Inspecione a janela novamente.'}
    node = target['node']
    if operation == 'click' and target['clickable']:
        interface, names = actions(node)
        index = next(index for index, name in enumerate(names) if name.lower() in CLICK_ACTIONS)
        return {'performed': interface.do_action(index)}
    if operation in ('insert', 'replace') and target['editable']:
        editable = node.get_editable_text_iface()
        text = command['text']
        if operation == 'replace':
            return {'performed': editable.set_text_contents(text)}
        reader = node.get_text_iface()
        if reader:
            return {'performed': editable.insert_text(max(0, reader.get_caret_offset()), text, len(text.encode('utf-8')))}
    return {'performed': False, 'message': 'A janela não ofereceu essa ação no controle selecionado.'}


def main(command):
    Atspi.set_timeout(230, 230)
    windows = list_windows(command['ownPid'])
    if command['op'] == 'windows':
        return {'windows': [public_window(window) for window in windows]}
    window = next((item for item in windows if item['id'] == command.get('windowId')), None)
    if not window:
        return {'performed': False, 'message': 'A janela selecionada não está mais disponível.'}
    if command['op'] == 'snapshot':
        return {'window': public_window(window), 'controls': [
            {key: value for key, value in control.items() if key != 'node'} for control in controls(window)
        ]}
    return apply_action(window, command)


try:
    print(json.dumps(main(json.load(sys.stdin)), ensure_ascii=False))
except (GLib.Error, ValueError, RuntimeError) as error:
    print(json.dumps({'message': str(error), 'performed': False}, ensure_ascii=False))
