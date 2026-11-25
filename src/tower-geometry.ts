export const towerStair = {
  x: 16.5,
  width: 2.6,
  front: 1.8,
  back: -6.2,
  steps: 16,
  rise: 2.56,
};

export const towerCore = { left: 18.2, right: 24, front: -.9, back: -6.2 };

export function harborFloor(x: number, z: number) {
  if (x < 15) return .2;
  if (z <= towerStair.back) return .2 + towerStair.rise;
  if (Math.abs(x - towerStair.x) > towerStair.width / 2 || z >= towerStair.front) return .2;
  const fraction = (towerStair.front - z) / (towerStair.front - towerStair.back);
  return .2 + Math.ceil(fraction * towerStair.steps) * towerStair.rise / towerStair.steps;
}

export function towerWall(x: number, z: number, padding = .24) {
  return x > towerCore.left - padding && x < towerCore.right + padding &&
    z > towerCore.back - padding && z < towerCore.front + padding;
}
