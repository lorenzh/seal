import type { LogEntry } from '../api/login';

/** What someone did, to go behind their name. */
const DONE: Record<string, string> = {
  'signed-in': 'signed in',
  'password-chosen': 'chose the password',
  'password-changed': 'changed the password',
  'two-factor-on': 'turned on two-factor sign-in',
  'two-factor-off': 'turned off two-factor sign-in',
  'passkey-added': 'added a passkey',
  'passkey-removed': 'removed a passkey',
  'agent-added': 'gave an agent access',
  'agent-changed': 'changed what an agent may do',
  'agent-removed': 'removed an agent',
  'print-asked': 'asked for a print',
  'print-refused': 'refused a print',
  'print-started': 'started a print',
  'print-paused': 'paused a print',
  'print-resumed': 'resumed a print',
  'print-stopped': 'stopped a print',
  'guard-on': 'turned on the emergency pause',
  'guard-off': 'turned off the emergency pause',
  'guard-paused': 'used the emergency pause',
  'guard-stopped': 'stopped a paused print because nobody answered',
  'settings-changed': 'changed the settings',
  'control-asked': 'asked to use a printer',
  'control-refused': 'refused to let an agent use a printer',
  'head-moved': 'moved the head of a printer',
  'heater-on': 'heated a printer',
  'heater-off': 'turned off the heat of a printer',
  'job-removed': 'deleted a job',
  'file-added': 'added a file',
  'file-changed': 'changed a document',
  'file-renamed': 'renamed a file',
  'file-moved': 'moved a file',
  'file-removed': 'deleted a file',
  'folder-added': 'created a project or folder',
  'folder-changed': 'changed a project or folder',
  'folder-removed': 'deleted a project or folder',
  'printer-added': 'added a printer',
  'printer-changed': 'changed a printer',
  'printer-removed': 'removed a printer',
  'plate-changed': 'changed the build plate',
  'camera-added': 'added a camera',
  'camera-changed': 'changed a camera',
  'camera-removed': 'deleted a camera',
  'photo-removed': 'deleted a photo of a calibration',
  'profile-saved': 'saved a profile',
  'profile-removed': 'deleted a profile',
  'spool-added': 'added a spool',
  'spool-changed': 'changed a spool',
  'spool-removed': 'deleted a spool',
};

export function actionText({ agent, action, times }: LogEntry): string {
  // Nobody knows who that was.
  if (action === 'sign-in-failed') {
    return times > 1 ? `${times} failed sign-ins` : 'A failed sign-in';
  }
  // The push service did that, while an agent asked for a print.
  if (action === 'device-lost') return 'Notifications stopped on a device';
  return `${agent ?? 'You'} ${DONE[action] ?? action}`;
}
