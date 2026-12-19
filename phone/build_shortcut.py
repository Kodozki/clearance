"""Builds the Clearance Check shortcut (unsigned plist).

The shortcut asks for your hub URL and API key once, when it is added, then on
each run asks the hub for the status and sends you to the Home Screen if
blocked. It holds no one's hub or key, so the same file works for everyone.

    python3 phone/build_shortcut.py unsigned.shortcut
    python3 phone/build_shortcut.py test.shortcut --test http://localhost:8766/x   (Mac test copy)
    shortcuts sign -m anyone -i unsigned.shortcut -o "phone/Clearance Check.shortcut"
"""
import plistlib, sys, uuid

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
TEST_URL = sys.argv[3] if len(sys.argv) > 3 and sys.argv[2] == '--test' else None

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
    # 4: if the answer contains "Blocked:"
    {'WFWorkflowActionIdentifier': 'is.workflow.actions.conditional',
     'WFWorkflowActionParameters': {'GroupingIdentifier': group, 'WFControlFlowMode': 0,
                                    'WFCondition': 99, 'WFConditionalActionString': 'Blocked:',
                                    'WFInput': {'Type': 'Variable', 'Variable': attachment(text_uuid, 'Text')}}},
]
if TEST_URL:
    # A test copy for the Mac: says which way it went instead of leaving the app.
    actions += [
        {'WFWorkflowActionIdentifier': 'is.workflow.actions.output',
         'WFWorkflowActionParameters': {'WFOutput': token_string(['BLOCKED ', (text_uuid, 'Text')])}},
        {'WFWorkflowActionIdentifier': 'is.workflow.actions.conditional',
         'WFWorkflowActionParameters': {'GroupingIdentifier': group, 'WFControlFlowMode': 1}},
        {'WFWorkflowActionIdentifier': 'is.workflow.actions.output',
         'WFWorkflowActionParameters': {'WFOutput': token_string(['CLEAR ', (text_uuid, 'Text')])}},
    ]
else:
    actions += [
        # 5: say why
        {'WFWorkflowActionIdentifier': 'is.workflow.actions.notification',
         'WFWorkflowActionParameters': {'WFNotificationActionTitle': 'Clearance',
                                        'WFNotificationActionBody': token_string([(text_uuid, 'Text')])}},
        # 6: leave the app
        {'WFWorkflowActionIdentifier': 'is.workflow.actions.returntohomescreen', 'WFWorkflowActionParameters': {}},
    ]
actions.append(
    # end if
    {'WFWorkflowActionIdentifier': 'is.workflow.actions.conditional',
     'WFWorkflowActionParameters': {'GroupingIdentifier': group, 'WFControlFlowMode': 2}})

shortcut = {
    'WFWorkflowActions': actions,
    'WFWorkflowClientVersion': '2605.0.5',
    'WFWorkflowMinimumClientVersion': 900,
    'WFWorkflowMinimumClientVersionString': '900',
    'WFWorkflowIcon': {'WFWorkflowIconStartColor': 1440408063, 'WFWorkflowIconGlyphNumber': 59511},
    'WFWorkflowImportQuestions': [] if TEST_URL else [
        {'ActionIndex': 0, 'Category': 'Parameter', 'ParameterKey': 'WFTextActionText', 'DefaultValue': '',
         'Text': 'Paste your Clearance hub URL (the web app link ending in /exec).'},
        {'ActionIndex': 1, 'Category': 'Parameter', 'ParameterKey': 'WFTextActionText', 'DefaultValue': '',
         'Text': 'Paste your Clearance API key (the API_KEY value in the hub\'s Script Properties).'},
    ],
    'WFWorkflowInputContentItemClasses': [],
    'WFWorkflowOutputContentItemClasses': [],
    'WFWorkflowTypes': [],
    'WFWorkflowHasShortcutInputVariables': False,
    'WFQuickActionSurfaces': [],
}
with open(OUT, 'wb') as f:
    plistlib.dump(shortcut, f, fmt=plistlib.FMT_BINARY)
print('wrote', OUT)
