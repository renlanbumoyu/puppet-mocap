export const REQUIRED_BONES = [
  'hips',
  'spine1',
  'spine2',
  'spine3',
  'neck',
  'head',
  'clavicleL',
  'clavicleR',
  'upper_armL',
  'upper_armR',
  'forearmL',
  'forearmR',
  'handL',
  'handR',
  'thighL',
  'thighR',
  'shinL',
  'shinR',
] as const;

export type RequiredBoneName = (typeof REQUIRED_BONES)[number];