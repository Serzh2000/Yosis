import assert from 'node:assert/strict';
import test from 'node:test';
import { partById } from '../src/lib/lab/catalog';
import {
  effectiveSensorOpts,
  placeSensorTool,
  STIMULUS_HALF_PERIOD_MS,
  toolsForSensor,
} from '../src/lib/lab/sensor-stimuli';

const placement = { center: { x: 40, y: 8, z: 60 }, turn: 1 };

test('every bench sensor has a matching tool or its own remote control', () => {
  for (const [id, def] of partById) {
    if (def.group === 'Датчики' && id !== 'ir-receiver') assert.ok(toolsForSensor(id).length, id);
  }
});

test('tools override individual readings without changing a saved value', () => {
  const dht = { def: 'dht11', opts: { temp: 26, humidity: 42 } };
  const burner = placeSensorTool('burner', dht.def, placement);
  const water = placeSensorTool('water', dht.def, placement);
  assert.deepEqual(effectiveSensorOpts(dht, placement, [burner, water]), {
    temp: 50,
    humidity: 90,
  });
  assert.deepEqual(effectiveSensorOpts(dht, placement, [water]), { temp: 26, humidity: 90 });
  assert.strictEqual(effectiveSensorOpts(dht, placement, []), dht.opts);
  assert.deepEqual(dht.opts, { temp: 26, humidity: 42 });

  const ldr = { def: 'sensor-light', opts: { stimulus: 20 } };
  const light = placeSensorTool('flashlight', ldr.def, placement);
  assert.equal(effectiveSensorOpts(ldr, placement, [light]).stimulus, 100);
  assert.equal(effectiveSensorOpts(ldr, placement, [{ ...light, x: light.x + 40 }]).stimulus, 40);
  assert.strictEqual(
    effectiveSensorOpts(ldr, placement, [{ ...light, x: light.x + 80 }]),
    ldr.opts,
  );
  assert.equal(ldr.opts.stimulus, 20);

  const lm75 = { def: 'lm75', opts: { temp: 24 } };
  assert.equal(effectiveSensorOpts(lm75, placement, [burner]).temp, 100);
  assert.equal(lm75.opts.temp, 24);
});

test('the hand placement works for both sonar mountings and loses a sideways palm', () => {
  const sensor = { def: 'hc-sr04', opts: { distance: 60 } };
  for (const upright of [true, false]) {
    for (const turn of [0, 1, 2, 3]) {
      const at = { ...placement, turn, part: { upright } };
      const hand = placeSensorTool('hand', sensor.def, at);
      assert.equal(effectiveSensorOpts(sensor, at, [hand]).distance, 32);
      const sideways = { ...hand, palmDown: false, angle: (hand.angle ?? 0) + Math.PI / 2 };
      assert.strictEqual(effectiveSensorOpts(sensor, at, [sideways]), sensor.opts);
      const nearer = { ...sensor, opts: { distance: 20 } };
      assert.strictEqual(effectiveSensorOpts(nearer, at, [hand]), nearer.opts);
    }
  }
});

test('the IR obstacle sensor responds in front and the linear Hall sensor resolves magnet poles', () => {
  const obstacle = { def: 'sensor-obstacle', opts: {} };
  const hand = placeSensorTool('hand', obstacle.def, placement);
  assert.deepEqual(effectiveSensorOpts(obstacle, placement, [hand]).on, [true]);
  const behind = { ...hand, x: 2 * placement.center.x - hand.x };
  assert.strictEqual(effectiveSensorOpts(obstacle, placement, [behind]), obstacle.opts);

  const hall = { def: 'sensor-hall49', opts: { stimulus: 0 } };
  const magnet = placeSensorTool('magnet', hall.def, placement);
  const north = { ...magnet, x: magnet.x - 10 };
  const south = { ...magnet, x: magnet.x + 10 };
  assert.ok(Number(effectiveSensorOpts(hall, placement, [north]).stimulus) > 0);
  assert.ok(Number(effectiveSensorOpts(hall, placement, [south]).stimulus) < 0);
});

test('motion tools alternate between active and saved states', () => {
  const sensor = { def: 'sensor-shock', opts: { on: [false] } };
  const shaker = placeSensorTool('shaker', sensor.def, placement);
  assert.deepEqual(effectiveSensorOpts(sensor, placement, [shaker]).on, [true]);
  assert.strictEqual(
    effectiveSensorOpts(sensor, placement, [shaker], STIMULUS_HALF_PERIOD_MS),
    sensor.opts,
  );
  assert.deepEqual(
    effectiveSensorOpts(sensor, placement, [shaker], 2 * STIMULUS_HALF_PERIOD_MS).on,
    [true],
  );
});
