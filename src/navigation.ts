import { regionAt } from "./checkpoint.ts";
import { move, type World } from "./world.ts";
import { towerStair } from "./tower-geometry.ts";

type Point = [number, number];
const landmarks = {
  "Market departure gate": [-20, 7],
  "Freight bell": [-26, -7],
  "Freight depot": [4.4, -6.7],
  "Cargo lift": [10, 0],
  "Signal tower radio desk": [19, -7],
  "Village promenade": [6.2, 12.15],
  "Dispatch Landing": [-3, 7],
} satisfies Record<string, Point>;

export const destinations = Object.keys(landmarks) as (keyof typeof landmarks)[];
export type Destination = typeof destinations[number];

export function walkingRoute(world: World, start: Point, destination: Destination): Point[] | null {
  const endpoint = landmarks[destination];
  const from = regionAt(start[0]);
  const to = regionAt(endpoint[0]);
  if (destination === "Freight bell" && world.gangway !== "raised") return null;
  if (destination === "Market departure gate" && world.gangway === "raised") return null;
  const officeApproach: Point[] = from === "quay" && start[0] < -11.9 && start[1] > 6.4 ? [[start[0], 6.4]] : [];
  if (from === to && from !== "tower") return [...officeApproach, endpoint];
  const crossesMarket = from === "market" || to === "market";
  const fromQuay = from === "market" ? from : "quay";
  const toQuay = to === "market" ? to : "quay";
  if (crossesMarket && !move(world, fromQuay, toQuay)) return null;
  const path: Point[] = [...officeApproach];
  const stairTop: Point = [towerStair.x, towerStair.back - .55];
  const stairFoot: Point = [towerStair.x, 1.8];
  if (from === "tower") {
    if (to === "tower") {
      if (start[1] <= towerStair.back) return [endpoint];
      if (Math.abs(start[0] - towerStair.x) <= .9) return [stairTop, endpoint];
      return [[start[0], 1.8], stairFoot, stairTop, endpoint];
    }
    if (start[1] <= towerStair.back) path.push(stairTop);
    else if (Math.abs(start[0] - towerStair.x) > .9) path.push([start[0], 1.8]);
    path.push(stairFoot, [13, 1]);
  }
  if (crossesMarket && from !== "tower") path.push([start[0], 1]);
  if (crossesMarket) path.push([from === "market" ? -11 : -15, 1]);
  if (to === "tower") path.push([13, 1], stairFoot, stairTop);
  return [...path, endpoint];
}
