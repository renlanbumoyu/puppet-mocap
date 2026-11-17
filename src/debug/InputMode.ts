export type InputMode = 'camera' | 'manual-intent' | 'manual-pose';

export const INPUT_MODE_LABELS: Record<InputMode, string> = {
  camera: '相机',
  'manual-intent': '手动意图',
  'manual-pose': '手动姿态',
};

export function parseInputMode(value: string | null): InputMode {
  if (value === 'manual-intent' || value === 'manual-pose') return value;
  return 'camera';
}
