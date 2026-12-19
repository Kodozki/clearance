"""Builds the Clearance shortcuts (unsigned plists).

Clearance Check asks for your hub URL and API key once, when it is added. Each
run asks the hub for the status. Blocked: it turns on the Work Focus (set it up
to hide your social apps), says what is left, and goes to the Home Screen.
Clear: it turns the Work Focus off. Given the input "sync" it stays in the
current app, which is what Clearance Sync does for timed checks.

    python3 phone/build_shortcut.py check.shortcut
    python3 phone/build_shortcut.py sync.shortcut --sync
    python3 phone/build_shortcut.py test.shortcut --test http://localhost:8799/   (Mac test copy)
    python3 phone/build_shortcut.py synctest.shortcut --sync "Clearance Test"
    shortcuts sign -m anyone -i check.shortcut -o "phone/Clearance Check.shortcut"
"""
import os, plistlib, sys, uuid

OUT = sys.argv[1]

hub_uuid = str(uuid.uuid4()).upper()
key_uuid = str(uuid.uuid4()).upper()
url_uuid = str(uuid.uuid4()).upper()
group = str(uuid.uuid4()).upper()
OBJ = '\ufffc'


def output(uuid_, name):
    return {'Type': 'ActionOutput', 'OutputUUID': uuid_, 'OutputName': name}


def token_string(parts):
    """parts: list of str or (uuid, name) tuples -> WFTextTokenString."""
    text, attachments = '', {}
    for p in parts:
        if isinstance(p, tuple):
            pos = len(text.encode('utf-16-le')) // 2
            attachments['{%d, 1}' % pos] = output(*p)
            text += OBJ
        else:
            text += p
    return {'Value': {'string': text, 'attachmentsByRange': attachments}, 'WFSerializationType': 'WFTextTokenString'}


def attachment(uuid_, name):
    return {'Value': output(uuid_, name), 'WFSerializationType': 'WFTextTokenAttachment'}


text_uuid = str(uuid.uuid4()).upper()
inner = str(uuid.uuid4()).upper()
TEST_URL = sys.argv[3] if len(sys.argv) > 3 and sys.argv[2] == '--test' else None
SYNC = len(sys.argv) > 2 and sys.argv[2] == '--sync'
CHECK_NAME = sys.argv[3] if SYNC and len(sys.argv) > 3 else 'Clearance Check'

# The shortcut's own input. "Clearance Sync" passes "sync" so a timed check
# never sends you out of the app you are using.
input_uuid = str(uuid.uuid4()).upper()


# The built-in Work Focus. FOCUS_ID and FOCUS_NAME override it for a Mac test.
FOCUS = {'Identifier': os.environ.get('FOCUS_ID', 'com.apple.focus.work'),
         'DisplayString': os.environ.get('FOCUS_NAME', 'Work')}


def focus(on):
    """Turns the Work Focus on (hides your social apps) or off."""
    return {'WFWorkflowActionIdentifier': 'is.workflow.actions.dnd.set',
            'WFWorkflowActionParameters': {'Enabled': 1 if on else 0,
                                           'FocusModes': FOCUS}}


def cond(mode, group_, **extra):
    params = {'GroupingIdentifier': group_, 'WFControlFlowMode': mode}
    params.update(extra)
    return {'WFWorkflowActionIdentifier': 'is.workflow.actions.conditional', 'WFWorkflowActionParameters': params}


def out(parts):
    """Mac test copy only: stop and say which way it went."""
    return {'WFWorkflowActionIdentifier': 'is.workflow.actions.output',
            'WFWorkflowActionParameters': {'WFOutput': token_string(parts)}}


if SYNC:
    # Clearance Sync: runs Clearance Check in its quiet mode.
    actions = [
        {'WFWorkflowActionIdentifier': 'is.workflow.actions.gettext',
         'WFWorkflowActionParameters': {'UUID': hub_uuid, 'WFTextActionText': 'sync'}},
        {'WFWorkflowActionIdentifier': 'is.workflow.actions.runworkflow',
         'WFWorkflowActionParameters': {'WFWorkflowName': CHECK_NAME, 'WFShowWorkflow': False,
                                        'WFInput': attachment(hub_uuid, 'Text')}},
    ]
else:
    actions = [
        # 0: the hub URL, filled in when the shortcut is added
        {'WFWorkflowActionIdentifier': 'is.workflow.actions.gettext',
         'WFWorkflowActionParameters': {'UUID': hub_uuid, 'WFTextActionText': TEST_URL or ''}},
        # 1: the API key, filled in when the shortcut is added
        {'WFWorkflowActionIdentifier': 'is.workflow.actions.gettext',
         'WFWorkflowActionParameters': {'UUID': key_uuid, 'WFTextActionText': 'test' if TEST_URL else ''}},
        # 2: ask the hub
        {'WFWorkflowActionIdentifier': 'is.workflow.actions.downloadurl',
         'WFWorkflowActionParameters': {'UUID': url_uuid,
                                        'WFURL': token_string([(hub_uuid, 'Text'), '?key=', (key_uuid, 'Text'), '&format=text'])}},
        # 3: the answer comes back as a file, so turn it into text that "contains" can check
        {'WFWorkflowActionIdentifier': 'is.workflow.actions.detect.text',
         'WFWorkflowActionParameters': {'UUID': text_uuid, 'WFInput': attachment(url_uuid, 'Contents of URL')}},
        # if the answer contains "Blocked:"
        cond(0, group, WFCondition=99, WFConditionalActionString='Blocked:',
             WFInput={'Type': 'Variable', 'Variable': attachment(text_uuid, 'Text')}),
        # hide the social apps
        focus(True),
        # say what is left
        {'WFWorkflowActionIdentifier': 'is.workflow.actions.notification',
         'WFWorkflowActionParameters': {'WFNotificationActionTitle': 'Clearance',
                                        'WFNotificationActionBody': token_string([(text_uuid, 'Text')])}},
        # the shortcut's input as text: "sync" from Clearance Sync, empty otherwise
        {'WFWorkflowActionIdentifier': 'is.workflow.actions.gettext',
         'WFWorkflowActionParameters': {'UUID': input_uuid, 'WFTextActionText': {
             'Value': {'string': OBJ, 'attachmentsByRange': {'{0, 1}': {'Type': 'ExtensionInput'}}},
             'WFSerializationType': 'WFTextTokenString'}}},
        # a timed check stays put; opening a social app goes back to the Home Screen
        cond(0, inner, WFCondition=99, WFConditionalActionString='sync',
             WFInput={'Type': 'Variable', 'Variable': attachment(input_uuid, 'Text')}),
    ]
    if TEST_URL:
        actions += [out(['BLOCKED STAY ', (text_uuid, 'Text')]), cond(1, inner),
                    out(['BLOCKED HOME ', (text_uuid, 'Text')])]
    else:
        actions += [cond(1, inner),
                    {'WFWorkflowActionIdentifier': 'is.workflow.actions.returntohomescreen', 'WFWorkflowActionParameters': {}}]
    actions += [
        cond(2, inner),
        cond(1, group),
        # clear: show the social apps again
        focus(False),
    ]
    if TEST_URL:
        actions.append(out(['CLEAR ', (text_uuid, 'Text')]))
    actions.append(cond(2, group))

shortcut = {
    'WFWorkflowActions': actions,
    'WFWorkflowClientVersion': '2605.0.5',
    'WFWorkflowMinimumClientVersion': 900,
    'WFWorkflowMinimumClientVersionString': '900',
    'WFWorkflowIcon': {'WFWorkflowIconStartColor': 1440408063, 'WFWorkflowIconGlyphNumber': 59511},
    'WFWorkflowImportQuestions': [] if (TEST_URL or SYNC) else [
        {'ActionIndex': 0, 'Category': 'Parameter', 'ParameterKey': 'WFTextActionText', 'DefaultValue': '',
         'Text': 'Paste your Clearance hub URL (the web app link ending in /exec).'},
        {'ActionIndex': 1, 'Category': 'Parameter', 'ParameterKey': 'WFTextActionText', 'DefaultValue': '',
         'Text': 'Paste your Clearance API key (the API_KEY value in the hub\'s Script Properties).'},
    ],
    'WFWorkflowInputContentItemClasses': [] if SYNC else ['WFStringContentItem'],
    'WFWorkflowOutputContentItemClasses': [],
    'WFWorkflowTypes': [],
    'WFWorkflowHasShortcutInputVariables': not SYNC,
    'WFQuickActionSurfaces': [],
}
with open(OUT, 'wb') as f:
    plistlib.dump(shortcut, f, fmt=plistlib.FMT_BINARY)
print('wrote', OUT)
