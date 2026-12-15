import * as THREE from 'three';
import { boards } from '../../../../../../../shared/boards';
import { mcuBoards } from '../../../shared/mcu';
import type { smallTang } from './tang-layout';
import type { BoardPart } from './board-parts';
import { box, cylinder, flat, mat, metal } from './materials';
import { usbSocket } from './package-art';
import { paintSilkscreen } from './textures';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

// Merge the contact rows. A forty-way socket still needs just one draw for its pins.
function contacts(group: THREE.Group, count: number, pitch: number, y: number, z: number) {
  const fingers = Array.from({ length: count }, (_, i) =>
    new THREE.BoxGeometry(0.26, 0.13, 1).translate((i - (count - 1) / 2) * pitch, y, z),
  );
  group.add(flat(new THREE.Mesh(mergeGeometries(fingers), mat('#c8a668', 0.38, 0.6))));
  fingers.forEach((geometry) => geometry.dispose());
}

function ribbon(group: THREE.Group, part: BoardPart) {
  const { w, d, h, id } = part;
  const width = Math.max(w, d),
    depth = Math.min(w, d);
  group.rotation.y = w < d ? Math.PI / 2 : part.z < 0 ? Math.PI : 0;
  const cream = mat('#eeeade', 0.57),
    latch = mat('#292b31', 0.48);
  group.add(
    box(width, h - 0.55, depth - 0.7, id === 'spi' ? latch : cream, 0, 0, 0.35),
    box(width - 1, h, 1.4, latch, 0, 0, -depth / 2 + 1.45),
    flat(box(width - 1, 0.42, 0.25, mat('#17191e'), 0, 0.75, depth / 2)),
  );
  contacts(group, id === 'camera' ? 24 : id === 'spi' ? 9 : 40, 0.5, 0.13, -depth / 2 + 0.34);
  for (const side of [-1, 1])
    group.add(flat(box(0.8, 0.3, depth - 1, metal(), (side * width) / 2, 0, 0.25)));
}

export function hdmi(group: THREE.Group, { w, d, h }: BoardPart) {
  // An open, bevelled Type-A shell, recessed black tongue and contacts at the right end.
  const profile = (path: THREE.Path, inset: number) => {
    const half = d / 2 - inset;
    path.moveTo(-half, h - inset);
    path.lineTo(half, h - inset);
    path.lineTo(half, 1.45 + inset);
    path.lineTo(half - 1.45, inset);
    path.lineTo(1.45 - half, inset);
    path.lineTo(-half, 1.45 + inset);
    path.closePath();
  };
  const shell = new THREE.Shape(),
    opening = new THREE.Path();
  profile(shell, 0);
  profile(opening, 0.38);
  shell.holes.push(opening);
  const geometry = new THREE.ExtrudeGeometry(shell, { depth: w, bevelEnabled: false })
    .rotateY(Math.PI / 2)
    .translate(-w / 2, 0, 0);
  const steel = mat('#c5c9cc', 0.35, 0.7),
    inside = mat('#16191e', 0.72);
  const shroud = new THREE.Mesh(geometry, steel);
  shroud.castShadow = shroud.receiveShadow = true;
  group.add(
    shroud,
    box(3, h - 1, d - 1, inside, -w / 2 + 1.35, 0.5, 0),
    box(w - 3, 1, d - 3, inside, 0.8, 3.3, 0),
  );
  for (const side of [-1, 1]) {
    group.add(flat(box(4, 0.05, 1.6, inside, 2.4, h, 3.6 * side)));
    group.add(flat(box(3.65, 0.09, 1.25, steel, 2.2, h + 0.04, 3.6 * side)));
  }
  const pins = new THREE.Group();
  pins.rotation.y = Math.PI / 2;
  contacts(pins, 10, 1, 4.33, w / 2 - 1.6);
  contacts(pins, 9, 1, 3.25, w / 2 - 1.6);
  contacts(pins, 19, 0.5, 0.1, -w / 2 - 0.3);
  group.add(pins);
}

function chip(group: THREE.Group, part: BoardPart, text: string, pinCount: number) {
  const { w, d, h } = part;
  const fpga = part.id === 'fpga';
  const face = mat('#22252f', 0.62);
  group.add(box(w, h, d, face));
  // QFN contacts stop just outside the package. Batch all four sides into one mesh.
  const pads: THREE.BoxGeometry[] = [];
  for (const sign of [-1, 1])
    for (let i = 0; i < pinCount / 4; i++) {
      const offset = ((i - (pinCount / 4 - 1) / 2) * Math.min(w, d) * 0.91) / (pinCount / 4);
      pads.push(
        new THREE.BoxGeometry(0.24, 0.23, 0.58).translate(offset, 0.12, (sign * d) / 2),
        new THREE.BoxGeometry(0.58, 0.23, 0.24).translate((sign * w) / 2, 0.12, offset),
      );
    }
  group.add(flat(new THREE.Mesh(mergeGeometries(pads), metal())));
  pads.forEach((pad) => pad.dispose());
  const lines = fpga
    ? [
        { text: 'GOWIN', x: w / 2, z: d * 0.37, size: w * 0.17, weight: 700 },
        { text, x: w / 2, z: d * 0.61, size: w * 0.133 },
      ]
    : [{ text, x: w / 2, z: d / 2, size: w * 0.195 }];
  const material = new THREE.MeshBasicMaterial({
    map: paintSilkscreen(w, d, lines),
    color: '#b9babe',
    transparent: true,
    depthWrite: false,
  });
  material.userData.own = true;
  const ink = new THREE.Mesh(new THREE.PlaneGeometry(w, d), material);
  ink.rotation.x = -Math.PI / 2;
  ink.position.y = h + 0.025;
  group.add(flat(ink), flat(cylinder(0.2, 0.035, mat('#a7a9a5'), -w / 2 + 0.55, h, -d / 2 + 0.55)));
}

/** Static hardware, sharing its dimensions with the bench's hover and selection targets. */
export function tangPackage(board: keyof typeof smallTang, part: BoardPart, top: number) {
  const { id, w, d, h, x, z } = part;
  const group = new THREE.Group();
  group.name = id;
  group.position.set(x, top, z);
  switch (id) {
    case 'usb':
      usbSocket(group, 0, 0, 0, 'C');
      break;
    case 'hdmi':
      hdmi(group, part);
      break;
    case 'camera':
    case 'spi':
    case 'fpc':
      ribbon(group, part);
      break;
    case 'fpga':
      chip(group, part, mcuBoards[board].chip, boards[board].pinCount);
      break;
    case 'debug':
      chip(
        group,
        part,
        board === 'tangnano' ? 'CH552' : board === 'tangnano1k' ? 'BL702S' : 'BL702',
        32,
      );
      break;
    case 'psram':
      chip(group, part, 'PSRAM', 8);
      break;
    case 'flash':
      chip(group, part, 'FLASH', 8);
      break;
    case 'osc':
      group.add(
        box(w, 0.24, d, mat('#b0976a')),
        box(w - 0.2, h - 0.24, d - 0.2, metal(), 0, 0.24, 0),
        flat(cylinder(0.18, 0.035, mat('#323640'), -0.98, h, -0.65)),
      );
      break;
  }
  return group;
}
