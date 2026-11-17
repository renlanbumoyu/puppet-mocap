import * as THREE from 'three';

/**
 * 帧内临时向量池。reset() 只回退指针，不清空对象；
 * 任何“单位元 / 零向量”语义都必须显式赋值，不能依赖池的初值。
 */
export class VecPool {
  private readonly items: THREE.Vector3[] = [];
  private pointer = 0;

  constructor(size = 16) {
    for (let i = 0; i < size; i++) this.items.push(new THREE.Vector3());
  }

  reset(): void {
    this.pointer = 0;
  }

  v(): THREE.Vector3 {
    if (this.pointer >= this.items.length) this.items.push(new THREE.Vector3());
    return this.items[this.pointer++];
  }
}

/** 与 VecPool 同规则的帧内临时四元数池。 */
export class QuatPool {
  private readonly items: THREE.Quaternion[] = [];
  private pointer = 0;

  constructor(size = 12) {
    for (let i = 0; i < size; i++) this.items.push(new THREE.Quaternion());
  }

  reset(): void {
    this.pointer = 0;
  }

  q(): THREE.Quaternion {
    if (this.pointer >= this.items.length) this.items.push(new THREE.Quaternion());
    return this.items[this.pointer++];
  }
}