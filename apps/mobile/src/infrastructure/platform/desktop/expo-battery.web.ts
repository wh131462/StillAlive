export const BatteryState = { UNKNOWN: 0, UNPLUGGED: 1, CHARGING: 2, FULL: 3, NOT_CHARGING: 4 } as const;

const unknownPowerState = { batteryLevel: -1, batteryState: BatteryState.UNKNOWN, lowPowerMode: false };

export function usePowerState() {
  return unknownPowerState;
}

export async function getPowerStateAsync() {
  return unknownPowerState;
}

export async function getBatteryLevelAsync(): Promise<number> {
  return -1;
}

export async function getBatteryStateAsync(): Promise<number> {
  return BatteryState.UNKNOWN;
}

export function addLowPowerModeListener(_listener: (event: { lowPowerMode: boolean }) => void) {
  return { remove() {} };
}

export function addBatteryLevelListener(_listener: (event: { batteryLevel: number }) => void) {
  return { remove() {} };
}

export function addBatteryStateListener(_listener: (event: { batteryState: number }) => void) {
  return { remove() {} };
}
