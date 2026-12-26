export const TrafficLight = Object.freeze({
  GREEN: 'green',
  YELLOW: 'yellow',
  RED: 'red',
});

export const TRAFFIC_LIGHT_LABELS = Object.freeze({
  [TrafficLight.GREEN]: 'Grün',
  [TrafficLight.YELLOW]: 'Gelb',
  [TrafficLight.RED]: 'Rot',
});

export function classify({ effectiveBudgetKcal, remainingKcal } = {}) {
  if (
    typeof effectiveBudgetKcal !== 'number' ||
    !Number.isFinite(effectiveBudgetKcal) ||
    typeof remainingKcal !== 'number' ||
    !Number.isFinite(remainingKcal)
  ) {
    throw new TypeError('effectiveBudgetKcal und remainingKcal müssen Zahlen sein');
  }
  if (remainingKcal < 0) {
    return TrafficLight.RED;
  }
  if (5 * remainingKcal >= effectiveBudgetKcal) {
    return TrafficLight.GREEN;
  }
  return TrafficLight.YELLOW;
}

export function trafficLightLabel(light) {
  return TRAFFIC_LIGHT_LABELS[light] ?? '';
}

export default TrafficLight;
