export type InputMode = 'finger-camera' | 'finger-keyboard' | 'camera' | 'manual-intent' | 'manual-pose';

export function isPracticeMode(mode: InputMode): boolean {
  return mode === 'finger-camera' || mode === 'finger-keyboard';
}

export const INPUT_MODE_LABELS: Record<InputMode, string> = {
  'finger-camera': '手掌跟随',
  'finger-keyboard': '键盘横移',
  camera: '臂势相机',
  'manual-intent': '手动意图',
  'manual-pose': '手动姿态',
};

export function parseInputMode(value: string | null): InputMode {
  if (value === 'manual-intent' || value === 'manual-pose' || value === 'camera' || value === 'finger-keyboard') return value;
  return 'finger-camera';
}
