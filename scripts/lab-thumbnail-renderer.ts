import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { PARTS } from '../src/lib/lab/catalog';
import { circuitPart } from '../src/components/lab/reference/bridge';
import { lookOf } from '../src/components/lab/reference/shared/catalog';
import { discreteKinds } from '../src/components/lab/reference/shared/mount';
import { partLayout } from '../src/components/lab/reference/src/mcu/scene/layout';
import { FLAT, OUTLINED } from '../src/components/lab/reference/src/mcu/scene/materials';
import { buildPart } from '../src/components/lab/reference/src/mcu/scene/models';

const WIDTH = 192;
const HEIGHT = 144;
const SCALE = 2;

function framePart(camera: THREE.OrthographicCamera, group: THREE.Object3D, isBare: boolean) {
  const box = new THREE.Box3();
  group.updateMatrixWorld(true);
  // A glow or a laser beam should not determine the size of the physical package.
  group.traverseVisible((child) => {
    if (child instanceof THREE.Mesh && child.layers.isEnabled(OUTLINED)) box.expandByObject(child);
  });
  if (box.isEmpty()) box.setFromObject(group);

  const center = box.getCenter(new THREE.Vector3());
  camera.position
    .copy(center)
    .add(new THREE.Vector3(0.48, isBare ? 0.4 : 0.9, 1).multiplyScalar(250));
  camera.lookAt(center);
  camera.updateMatrixWorld(true);

  const projected = new THREE.Box3();
  for (const x of [box.min.x, box.max.x]) {
    for (const y of [box.min.y, box.max.y]) {
      for (const z of [box.min.z, box.max.z]) {
        projected.expandByPoint(new THREE.Vector3(x, y, z).applyMatrix4(camera.matrixWorldInverse));
      }
    }
  }
  const projectedCenter = projected.getCenter(new THREE.Vector3());
  const size = projected.getSize(new THREE.Vector3());
  const width = Math.max(size.x, size.y * (WIDTH / HEIGHT)) * 1.12;
  const height = width * (HEIGHT / WIDTH);
  camera.left = projectedCenter.x - width / 2;
  camera.right = projectedCenter.x + width / 2;
  camera.top = projectedCenter.y + height / 2;
  camera.bottom = projectedCenter.y - height / 2;
  camera.updateProjectionMatrix();
}

export function renderLabThumbnails(): { id: string; image: string }[] {
  const renderer = new THREE.WebGLRenderer({
    alpha: true,
    antialias: true,
    preserveDrawingBuffer: true,
  });
  renderer.setSize(WIDTH * SCALE, HEIGHT * SCALE, false);
  renderer.setClearColor(0, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 1200);
  camera.layers.enable(FLAT);
  const hemisphere = new THREE.HemisphereLight('#f8fbff', '#bba995', 0.72);
  const key = new THREE.DirectionalLight('#fff4e5', 2.35);
  key.position.set(-45, 85, 65);
  const fill = new THREE.DirectionalLight('#e3efff', 0.75);
  fill.position.set(36, 32, -55);
  scene.add(hemisphere, key, fill);

  const environment = new RoomEnvironment();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const reflection = pmrem.fromScene(environment, 0.04);
  scene.environment = reflection.texture;
  scene.environmentIntensity = 0.65;
  environment.dispose();

  const image = document.createElement('canvas');
  image.width = WIDTH;
  image.height = HEIGHT;
  const context = image.getContext('2d', { willReadFrequently: true })!;
  context.imageSmoothingQuality = 'high';

  try {
    return PARTS.map((def) => {
      const part = circuitPart({ uid: def.id, def: def.id, x: 0, y: 0, turn: 0, opts: {} });
      const bare = discreteKinds.has(lookOf(part.kind));
      const model = buildPart(partLayout(part, { x: 0, y: 0, z: 0 }, bare), bare);
      scene.add(model.group);
      try {
        model.update({ part, leds: [], powered: false, time: 0 });
        framePart(camera, model.group, bare);
        renderer.render(scene, camera);
        context.clearRect(0, 0, WIDTH, HEIGHT);
        context.drawImage(renderer.domElement, 0, 0, WIDTH, HEIGHT);
        const alpha = context.getImageData(0, 0, WIDTH, HEIGHT).data;
        if (!alpha.some((value, index) => index % 4 === 3 && value > 60)) {
          throw new Error(`Empty thumbnail: ${def.id}`);
        }
        return { id: def.id, image: image.toDataURL('image/webp', 0.9) };
      } finally {
        scene.remove(model.group);
        model.dispose();
      }
    });
  } finally {
    reflection.dispose();
    pmrem.dispose();
    renderer.dispose();
  }
}
