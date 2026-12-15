import { PixooItemError } from "./pixooItemError.js";

// Frame grouping in Anyka divoom_disp_clock_send_disp_item().
const groups = [
  [[59, 60, 61, 62, 69, 70, 71, 72], 10, "pixoo.digits"],
  [[57], 12, "pixoo.hourOrder"],
  [[58], 12, "pixoo.minuteOrder"],
  [[79], 12, "pixoo.monthOrder"],
  [[66, 171], 7, "pixoo.weekdayOrder"],
  [[68], 60, "pixoo.secondOrder"],
  [[73], 2],
  [[105], 2, "pixoo.dayNightOrder"],
  [[74], 3, "pixoo.wifiOrder"],
  [[18, 55, 63, 64, 81, 85, 89, 93, 124], 10, "pixoo.weatherOrder"]
];

const byType = new Map(groups.flatMap(([ids, multiple, orderKey]) =>
  ids.map(id => [id, { multiple, orderKey }])
));

export function imageFrameRule(type) {
  return byType.get(type);
}

const spectrumSizes = new Map([
  [34, { width: 31, height: 16 }],
  [50, { width: 31, height: 16 }],
  [106, { width: 14, height: 9 }]
]);

export function imageMinimumSize(type) {
  return spectrumSizes.get(type);
}

export function validateImageSizes(items) {
  for (const [index, item] of items.entries()) {
    const { type, w, h } = item;
    const minimum = imageMinimumSize(type);
    if (minimum && w !== 0 && h !== 0 && (w < minimum.width || h < minimum.height)) {
      throw new PixooItemError(index, item, `${w}×${h} px · 最小尺寸 / requires at least ${minimum.width}×${minimum.height} px`);
    }
  }
}
