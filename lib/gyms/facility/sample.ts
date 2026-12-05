import modelsJson from "./models.json";

/*
 * The sample gym the /for-gyms floor showcase draws.
 *
 * A port of the web app's sample facility (gym_website,
 * redprint.webapp/src/modules/Equipment/sampleFacility.js), trimmed to
 * what the marketing page shows: the two floors, where every machine
 * stands, how much each was used, and the handful with something wrong.
 * The layout order and the usage seed are kept exactly, so the hours
 * here are the hours the product's own demo shows. Everything is made
 * up; no gym's data is in this file.
 *
 * Positions are a machine's centre in metres from its floor's top-left
 * corner; rotation is the way its user side points, in degrees
 * clockwise from "down" on the plan.
 */

export type EquipmentType = "cardio" | "selectorized" | "plate_loaded" | "free_weight" | "cable";
export type ModelInfo = { label: string; type: EquipmentType; size: [number, number, number] };
export const MODELS = modelsJson as unknown as Record<string, ModelInfo>;

export type Fixture =
  | { kind: "entrance"; from: [number, number]; to: [number, number] }
  | { kind: "desk" | "stairs"; x: number; y: number; w: number; d: number };

export type Floor = {
  id: string;
  name: string;
  level: number;
  outline: [number, number][];
  fixtures: Fixture[];
};

export type Condition = "in_service" | "out_of_order" | "open_issue" | "tag_alert";

export type Machine = {
  id: string;
  name: string;
  modelId: string;
  type: EquipmentType;
  floorId: string;
  x: number;
  y: number;
  rotation: number;
  /** Hours of use over the last 30 days. */
  hours: number;
  sessions: number;
  /** `hours` as a share of the busiest machine's, 0..1. */
  heat: number;
  condition: Condition;
};

export type Issue = {
  machine: string;
  title: string;
  status: "reported" | "in_progress";
  ago: string;
};

export type Facility = {
  floors: Floor[];
  machines: Machine[];
  byName: Map<string, Machine>;
  issues: Issue[];
  /** Tags worth a look, weakest first: [machine name, battery 0..1]. */
  tagBatteries: [string, number][];
  /** [day][hour from 6a], as a share of the busiest hour. */
  busyHours: number[][];
};

function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SHORT: Record<string, string> = {
  treadmill: "Treadmill", "elliptical-cross-trainer": "Elliptical", "stair-climber-stepmill": "Stair Climber",
  "upright-bike": "Upright Bike", "recumbent-bike": "Recumbent Bike", rower: "Rower", "ski-erg": "Ski Erg",
  "vertical-climber": "Vertical Climber", "arm-crank-erg-ube": "Arm Ergometer", "power-squat-rack": "Power Rack",
  "smith-machine": "Smith Machine", "barbell-bench-press-station": "Bench Press", "dumbbell-rack": "Dumbbell Rack",
  "adjustable-bench": "Adjustable Bench", "fixed-barbell-rack": "Barbell Rack", "kettlebell-rack": "Kettlebell Rack",
  "medicine-ball-rack": "Med Ball Rack", "cable-crossover-dual-tower": "Cable Crossover",
  "chest-press-machine-selectorized": "Chest Press", "lat-pulldown": "Lat Pulldown",
  "seated-row-machine-selectorized": "Seated Row", "shoulder-press-machine-selectorized": "Shoulder Press",
  "pec-deck-fly-machine": "Pec Deck", "leg-extension-machine": "Leg Extension", "seated-leg-curl-machine": "Leg Curl",
  "hip-abduction-adduction-machine": "Hip Abductor", "bicep-curl-machine": "Bicep Curl",
  "tricep-machine-dip-extension": "Tricep Press", "ab-crunch-machine": "Ab Crunch", "torso-rotation-machine": "Torso Rotation",
  "lateral-raise-machine": "Lateral Raise", "seated-calf-selectorized": "Seated Calf", "back-extension-selectorized": "Back Extension",
  "assisted-pull-up-dip-machine": "Assisted Pull-up", "pulldown-low-row-combo-tower": "Pulldown Tower",
  "seated-horizontal-leg-press": "Seated Leg Press", "chest-press-machine-plate-loaded-iso": "Iso Chest Press",
  "shoulder-press-machine": "Iso Shoulder Press", "lat-pulldown-plate-loaded": "Iso Lat Pulldown",
  "plate-loaded-row-iso-lateral": "Iso Row", "leg-extension-plate-loaded": "Iso Leg Extension",
  "leg-curl-plate-loaded": "Iso Leg Curl", "45-leg-press": "Leg Press", "hack-squat-v-squat": "Hack Squat",
  "belt-squat": "Belt Squat", "pendulum-squat": "Pendulum Squat", "bicep-curl-machine-plate-loaded": "Iso Bicep Curl",
  "seated-dip-plate-loaded": "Seated Dip", "seated-calf-raise": "Calf Raise", "vertical-leg-press": "Vertical Leg Press",
  "kneeling-glute-kickback-plate-loaded": "Glute Kickback", "functional-rig-trx-frame": "Functional Rig",
  "compact-functional-trainer": "Functional Trainer", "single-pulley-column": "Pulley Column",
  "glute-drive-hip-thrust-machine": "Glute Drive",
};

type Spot = { floor: string; model: string; x: number; y: number; rotation: number };

function layout(): Spot[] {
  const spots: Spot[] = [];
  const put = (floor: string, model: string, x: number, y: number, rotation = 0) =>
    spots.push({ floor, model, x, y, rotation });
  const row = (floor: string, models: string[], y: number, x0: number, step: number, rotation = 0, count = models.length) => {
    for (let i = 0; i < count; i++) put(floor, models[i % models.length], x0 + i * step, y, rotation);
  };

  // Floor 1: cardio along the window wall, two back-to-back rows of
  // stack machines, free weights in the right wing.
  row("f1", ["treadmill"], 1.6, 1.5, 1.4, 0, 12);
  row("f1", ["elliptical-cross-trainer"], 1.6, 18.6, 1.25, 0, 8);
  row("f1", ["stair-climber-stepmill"], 1.3, 29.2, 1.5, 0, 4);
  row("f1", ["upright-bike"], 5.4, 1.5, 1.0, 0, 10);
  row("f1", ["recumbent-bike"], 5.6, 12.4, 1.2, 0, 6);
  row("f1", ["rower"], 5.9, 20.6, 1.1, 0, 6);
  row("f1", ["ski-erg"], 5.4, 28.4, 1.2, 0, 2);
  row("f1", ["vertical-climber"], 5.4, 31.2, 1.5, 0, 2);
  put("f1", "arm-crank-erg-ube", 34.6, 5.6);
  const stack = [
    "lat-pulldown", "chest-press-machine-selectorized", "seated-row-machine-selectorized", "leg-extension-machine",
    "seated-leg-curl-machine", "shoulder-press-machine-selectorized", "pec-deck-fly-machine", "hip-abduction-adduction-machine",
    "bicep-curl-machine", "tricep-machine-dip-extension", "ab-crunch-machine", "lateral-raise-machine",
    "torso-rotation-machine", "seated-calf-selectorized", "back-extension-selectorized", "assisted-pull-up-dip-machine",
    "pulldown-low-row-combo-tower", "standing-kneeling-leg-curl", "seated-horizontal-leg-press",
  ];
  const stackRows: [number, number][] = [[11.2, 0], [14.6, 180], [19.8, 0], [23.2, 180]];
  stackRows.forEach(([y, rot], r) => {
    for (let i = 0; i < 12; i++) put("f1", stack[(r * 12 + i) % stack.length], 2.4 + i * 2.75, y, rot);
  });
  row("f1", ["power-squat-rack"], 3.2, 40.4, 2.6, 0, 6);
  row("f1", ["smith-machine"], 8.6, 40.4, 2.2, 0, 2);
  row("f1", ["barbell-bench-press-station"], 8.6, 45.4, 2.3, 0, 4);
  put("f1", "dumbbell-rack", 42.0, 13.2, 90);
  put("f1", "dumbbell-rack", 45.6, 13.2, 90);
  put("f1", "dumbbell-rack", 49.2, 13.2, 90);
  row("f1", ["adjustable-bench"], 16.4, 40.6, 1.75, 0, 8);
  put("f1", "fixed-barbell-rack", 40.8, 20.4);
  put("f1", "kettlebell-rack", 42.6, 20.4);
  put("f1", "medicine-ball-rack", 44.2, 20.4);
  put("f1", "cable-crossover-dual-tower", 47.4, 21.2);
  put("f1", "cable-crossover-dual-tower", 52.6, 21.2);

  // Floor 2, the mezzanine: plate-loaded rows and a functional corner.
  const plate = [
    "45-leg-press", "chest-press-machine-plate-loaded-iso", "plate-loaded-row-iso-lateral", "hack-squat-v-squat",
    "shoulder-press-machine", "leg-extension-plate-loaded", "lat-pulldown-plate-loaded", "leg-curl-plate-loaded",
    "belt-squat", "seated-calf-raise", "pendulum-squat", "bicep-curl-machine-plate-loaded",
    "seated-dip-plate-loaded", "vertical-leg-press", "kneeling-glute-kickback-plate-loaded",
  ];
  const plateRows: [number, number][] = [[2.6, 0], [8.2, 180], [13.6, 0]];
  plateRows.forEach(([y, rot], r) => {
    for (let i = 0; i < 8; i++) put("f2", plate[(r * 8 + i) % plate.length], 2.8 + i * 4.0, y, rot);
  });
  put("f2", "functional-rig-trx-frame", 7.0, 19.6, 90);
  put("f2", "cable-crossover-dual-tower", 16.2, 19.2);
  put("f2", "compact-functional-trainer", 21.4, 19.2);
  put("f2", "compact-functional-trainer", 23.6, 19.2);
  put("f2", "single-pulley-column", 26.0, 19.2);
  put("f2", "single-pulley-column", 27.6, 19.2);
  put("f2", "glute-drive-hip-thrust-machine", 31.4, 19.0);
  put("f2", "glute-drive-hip-thrust-machine", 34.4, 19.0);
  return spots;
}

const OUT_OF_ORDER = ["Treadmill 7", "Elliptical 4", "Smith Machine 2"];
const OPEN_ISSUE = ["Chest Press 2", "Power Rack 5", "Cable Crossover 3", "Lat Pulldown 3"];
const TAG_ALERT = ["Upright Bike 9", "Leg Curl 2", "Rower 2"];

export function buildSampleFacility(): Facility {
  const floors: Floor[] = [
    {
      id: "f1",
      name: "Floor 1",
      level: 1,
      outline: [[0, 0], [56, 0], [56, 26], [42, 26], [42, 36], [0, 36]],
      fixtures: [
        { kind: "entrance", from: [8, 36], to: [12, 36] },
        { kind: "desk", x: 10, y: 32.2, w: 6, d: 1.4 },
        { kind: "stairs", x: 39.4, y: 31, w: 2.6, d: 4.6 },
      ],
    },
    {
      id: "f2",
      name: "Floor 2 · Mezzanine",
      level: 2,
      outline: [[0, 0], [38, 0], [38, 22], [0, 22]],
      fixtures: [{ kind: "stairs", x: 36.4, y: 3.6, w: 2.6, d: 4.6 }],
    },
  ];

  // Usage: busy spots scattered over both floors, a few standout
  // machines anywhere, the rest quiet. [floor, x, y, strength, reach m]
  const urand = seeded(4410);
  const HOT: [string, number, number, number, number][] = [
    ["f1", 5.0, 1.6, 0.45, 3],
    ["f1", 13.5, 12.9, 0.6, 3.5],
    ["f1", 45.5, 3.2, 1.0, 5],
    ["f1", 46.0, 13.6, 0.8, 4],
    ["f1", 23.0, 5.9, 0.35, 3],
    ["f1", 30.0, 21.5, 0.55, 3.5],
    ["f2", 8.0, 2.6, 0.95, 6],
    ["f2", 22.0, 19.2, 0.8, 4],
  ];
  const usageOf = (s: Spot) => {
    let u = 0.01 + 0.4 * urand() ** 1.8;
    if (urand() < 0.08) u += 0.4;
    HOT.forEach(([floor, x, y, strength, reach]) => {
      if (floor === s.floor) u += strength * Math.exp(-(((s.x - x) ** 2 + (s.y - y) ** 2) / reach ** 2));
    });
    return 1.5 + Math.min(1.1, u) * 110;
  };

  const counts: Record<string, number> = {};
  const machines: Machine[] = layout().map((s, index) => {
    const info = MODELS[s.model];
    const short = SHORT[s.model] || info.label;
    counts[short] = (counts[short] || 0) + 1;
    const name = `${short} ${counts[short]}`;
    const raw = usageOf(s);
    return {
      id: `eq_${index + 1}`,
      name,
      modelId: s.model,
      type: info.type,
      floorId: s.floor,
      x: s.x,
      y: s.y,
      rotation: s.rotation,
      hours: Math.round(raw * 10) / 10,
      sessions: Math.round((raw * 60) / (info.type === "cardio" ? 32 : 7)),
      heat: 0,
      condition: OUT_OF_ORDER.includes(name)
        ? "out_of_order"
        : OPEN_ISSUE.includes(name)
          ? "open_issue"
          : TAG_ALERT.includes(name)
            ? "tag_alert"
            : "in_service",
    };
  });
  const maxHours = Math.max(...machines.map((m) => m.hours));
  machines.forEach((m) => (m.heat = maxHours ? m.hours / maxHours : 0));

  // How busy the gym is by day and hour, 6a to 10p: an early rush and
  // a lunch bump on weekdays, the evening peak midweek, late mornings
  // at the weekend.
  const brand = seeded(611);
  const bump = (h: number, at: number, width: number) => Math.exp(-(((h - at) / width) ** 2));
  const EVENING = [0.85, 0.95, 1, 0.95, 0.7, 0, 0];
  const busyHours = EVENING.map((evening, d) =>
    Array.from({ length: 17 }, (_, i) => {
      const h = 6 + i;
      const v =
        d < 5
          ? 0.12 + 0.45 * bump(h, 7, 1.3) + 0.3 * bump(h, 12.3, 1.1) + evening * bump(h, 17.8, 1.6)
          : 0.08 + (d === 5 ? 0.55 : 0.42) * bump(h, 10.5, 2.4);
      return Math.round(Math.min(1, Math.max(0, v + (brand() - 0.5) * 0.08)) * 100) / 100;
    }),
  );

  return {
    floors,
    machines,
    byName: new Map(machines.map((m) => [m.name, m])),
    issues: [
      { machine: "Treadmill 7", title: "Belt slipping at high speed", status: "reported", ago: "Yesterday" },
      { machine: "Chest Press 2", title: "Seat adjustment knob missing", status: "reported", ago: "3 days ago" },
      { machine: "Cable Crossover 3", title: "Frayed cable, left side", status: "in_progress", ago: "5 days ago" },
      { machine: "Lat Pulldown 3", title: "Pulley noise", status: "in_progress", ago: "7 days ago" },
      { machine: "Power Rack 5", title: "Safety bar pin sticking", status: "reported", ago: "9 days ago" },
    ],
    tagBatteries: [
      ["Upright Bike 9", 0.12],
      ["Ski Erg 1", 0.41],
      ["Pec Deck 3", 0.41],
    ],
    busyHours,
  };
}

export const floorName = (f: Facility, id: string) => f.floors.find((fl) => fl.id === id)?.name.split(" · ")[0] ?? "";
