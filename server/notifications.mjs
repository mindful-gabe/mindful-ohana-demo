// Personal details never appear in the kiosk summary. No notifications are deleted.
export const PASSCODE_REMINDER = 'Please choose your own passcode. Any 4 numbers (not 1234).';
export function createNotifications({ store, now = () => Date.now() }) {
  const read = async (key) => (await store.get(`notif:${key}`)) || { items: [] };
  async function put(key, item) {
    const s = await read(key);
    if (s.items.some((i) => i.id === item.id)) return;
    s.items.push({ ...item, createdAt: new Date(now()).toISOString(), open: true });
    await store.set(`notif:${key}`, s);
  }
  async function resolve(key, id) {
    const s = await read(key);
    for (const i of s.items) if (i.id === id) { i.open = false; i.resolvedAt = new Date(now()).toISOString(); }
    await store.set(`notif:${key}`, s);
  }
  return {
    put, resolve,
    async reminder(coach, isDefault, enabled) {
      if (!enabled) return;
      const s = await read(coach.key);
      if (isDefault) {
        const item = s.items.find((i) => i.id === 'passcode');
        if (item) { item.open = true; await store.set(`notif:${coach.key}`, s); }
        else await put(coach.key, { id: 'passcode', type: 'passcode', text: PASSCODE_REMINDER });
      } else await resolve(coach.key, 'passcode');
    },
    async mine(key, suggest) { return (await read(key)).items.filter((i) => i.open && (i.type !== 'passcode' || suggest)); },
    async summary(coaches, suggest) {
      const out = [];
      for (const c of coaches) for (const i of (await read(c.key)).items) if (i.open && (i.type !== 'passcode' || suggest)) out.push({ id: i.id, type: i.type, coachKey: c.key, coachName: c.first, createdAt: i.createdAt });
      return out.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },
    async resolveShift(key, shiftId) {
      const s = await read(key);
      for (const i of s.items) if (i.shiftId === shiftId) { i.open = false; i.resolvedAt = new Date(now()).toISOString(); }
      await store.set(`notif:${key}`, s);
    },
  };
}
