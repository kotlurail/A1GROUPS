type Notice = { id: number; state: 'pending' | 'success' | 'error'; text: string };
let notices: Notice[] = [];
let nextId = 0;
const listeners = new Set<() => void>();
const changes = new Set<(resource: string) => void>();
export function onChange(listener: (resource: string) => void) {
  changes.add(listener);
  return () => { changes.delete(listener); };
}
export function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export const snapshot = () => notices;

function publish(next: Notice[]) {
  notices = next;
  listeners.forEach(listener => listener());
}

export function dismiss(id: number) {
  publish(notices.filter(n => n.id !== id));
}

const labels: Record<string, string> = {
  bookings: 'Booking', transactions: 'Transaction', inventory: 'Inventory item',
  employees: 'Staff record', rentals: 'Rental', events: 'Estimate',
  decors: 'Decor event', 'decor-items': 'Decor item', upload: 'Image', accounts: 'Account',
};

export function beginChange(path: string, method?: string) {
  if (!method || method === 'GET' || path.startsWith('/api/auth/')) return;
  const resource = path.split(/[/?]/)[2];
  const label = path.includes('/attendance') ? 'Attendance' : path.includes('/cash') ? 'Staff payment'
    : labels[resource] ?? 'Record';
  const [action, done] = method === 'DELETE' ? ['Deleting', 'deleted']
    : resource === 'upload' ? ['Uploading', 'uploaded']
    : method === 'POST' ? ['Saving', 'saved'] : ['Updating', 'updated'];
  const id = ++nextId;
  publish([...notices, { id, state: 'pending', text: action + ' ' + label.toLowerCase() + '…' }]);
  function update(state: Notice['state'], text: string) {
    publish(notices.map(n => n.id === id ? { id, state, text } : n));
  }
  const slow = setTimeout(() => update('pending', label + ' • Still waiting for confirmation…'), 8000);
  return (result: 'success' | 'rejected' | 'timeout' | 'unknown') => {
    clearTimeout(slow);
    // A lost response can still mean the server committed the change.
    if (result !== 'rejected') changes.forEach(listener => listener(resource));
    if (result === 'success') {
      update('success', label + ' ' + done);
      setTimeout(() => dismiss(id), 3500);
    } else if (result === 'rejected') {
      update('error', label + ' could not be ' + done + '. Check your details and try again.');
    } else {
      const reason = result === 'timeout' ? 'Request timed out.' : 'No confirmation received.';
      update('error', label + ' • ' + reason + ' Refresh and check the record before trying again.');
    }
  };
}
