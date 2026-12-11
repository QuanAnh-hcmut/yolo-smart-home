export const DOOR_AUTO_LOCK_DELAY_MS = 60_000;

export function scheduleDoorAutoLock(onAutoLock: () => void): ReturnType<typeof setTimeout> {
  return setTimeout(onAutoLock, DOOR_AUTO_LOCK_DELAY_MS);
}
