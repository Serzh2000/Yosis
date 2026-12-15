import * as THREE from 'three';
import type { MegaBoardId } from '../../../../../../../shared/boards';
import type { BoardPart } from './board-parts';
import { box, cylinder, flat, mat, metal } from './materials';
import { usbSocket, leadFrame } from './package-art';
import { at, mark, print, strip, passives, capacitor } from './primer-package';
import { hdmi } from './tang-package';
import { megaCore, megaLedHeight, megaParts } from './mega-layout';

const steel = mat('#c2c9d0', 0.35, 0.72),
  dark = mat('#151a22'),
  gold = mat('#d7ad60', 0.34, 0.58),
  chip = mat('#262a32'),
  white = mat('#f1efe8');
export function megaInk(board: MegaBoardId) {
  const keys = megaParts(board)
    .filter((part) => /^s\d$/.test(part.id))
    .map(({ id, x, z }) => mark(id.toUpperCase(), x, z + 3.3, 1.15));
  if (board === 'tangconsole138k')
    return [
      ...keys,
      mark('TANG CONSOLE', 0, -19.8, 1.25),
      mark('J9', 33, 24),
      mark('J10', 33, -24),
    ];
  if (board === 'tangmega138kpro')
    return [
      ...keys,
      mark('PMOD0', -37, -30),
      mark('PMOD1', -14, -30),
      mark('PMOD2', 9, -30),
      mark('TANG MEGA 138K PRO', -2, 28, 1.55),
      mark('8 GT/s  ×4', -2, 32, 1.7),
      mark('SDRAM', 32, 27, 1.05),
      mark('JTAG', 60, 9),
      mark('USB', 60, -5),
      ...Array.from({ length: 6 }, (_, i) => mark('D' + i, 46 + i * 3.1, -32, 0.95)),
    ];
  return [
    ...keys,
    mark('PMOD1', -16, -27),
    mark('J13', -1, 27),
    mark('J14', -1, -18),
    mark('TANG', -26, -6, 3.45),
    mark('MEGA', -26, -1.6, 3.45),
    mark('138K', -26, 2.3, 2.55),
    mark('SIPEED', 11, 29, 2.65),
    mark('JTAG', -61, -13, 1.1),
    mark('HDMI', 4, -24, 1),
    mark('USB', 25, -22, 1),
  ];
}

function som(group: THREE.Group, board: MegaBoardId) {
  const { x, z, w, d } = megaCore(board);
  const core = at(group, 'som', x, z);
  core.add(box(w - 6, 2.6, d - 6, dark), box(w, 1, d, mat('#202730'), 0, 2.6, 0));
  for (const dx of [-1, 1])
    for (const dz of [-1, 1]) {
      const cx = dx * (w / 2 - 2.1),
        cz = dz * (d / 2 - 2.1);
      core.add(
        cylinder(1.5, 0.3, gold, cx, 3.6, cz),
        cylinder(1.15, 0.42, dark, cx, 3.9, cz),
        flat(box(1.6, 0.05, 0.25, metal(), cx, 4.32, cz)),
      );
    }
  const pro = board === 'tangmega138kpro';
  print(core, w, d, 3.6, [
    mark('SIPEED', 0, -d / 2 + 2, 1.55),
    mark(pro ? 'TANG MEGA  138K  PRO' : 'TANG MEGA    138K', -3, d / 2 - 2, 1.7),
  ]);
  for (const side of [-1, 1]) {
    passives(core, pro ? 20 : 13, 3.6, side * (pro ? 13 : 11.5), 8);
    passives(core, pro ? -24 : -19, 3.6, side * 11, 3);
    if (pro) passives(core, -7, 3.6, side * 16, 18);
  }
}

function pmod(group: THREE.Group, board: MegaBoardId) {
  const compact = board === 'tangconsole138k',
    height = megaLedHeight(board);
  const module = at(group, 'pmod-led', compact ? -38.6 : -40, compact ? 10 : -31.5);
  if (compact) module.rotation.y = -Math.PI / 2;
  // Recess the two rows of posts in the carrier socket and raise the daughtercard.
  module.add(box(15.2, 7, 5.1, dark), box(17.3, 1, 7.6, mat('#215287'), 0, height - 1, 0));
  strip(module, 6, 2.54, 0, 7, -1.27, 0.6, 1.5, 0.6, gold);
  strip(module, 6, 2.54, 0, 7, 1.27, 0.6, 1.5, 0.6, gold);
  if (compact) passives(module, 0, height, 2.25, 8);
}

function pci(group: THREE.Group, x: number, z: number) {
  // Two notched banks of gold fingers on the carrier's PCIe edge.
  for (const [cx, n] of [
    [x - 12, 11],
    [x + 6, 22],
  ]) {
    group.add(box(n + 1.2, 1.55, 8, chip, cx, -1.55, z));
    strip(group, n, 1, cx, 0, z + 1, 0.68, 0.05, 5.2, gold);
  }
}
function extras(group: THREE.Group, board: MegaBoardId) {
  const pro = board === 'tangmega138kpro';
  if (!pro) pmod(group, board);
  if (board === 'tangconsole138k') {
    for (const z of [-8, 8]) passives(group, 31, 0, z, 5);
    group.add(box(2.9, 1.6, 13, white, 41, 0, 0));
    return;
  }
  pci(group, pro ? -10 : 0, pro ? 43 : 39);
  for (let i = 0; i < 3; i++) capacitor(group, pro ? -33 : 52, pro ? -18 + i * 6 : 5 + i * 6);
  const dip = at(group, 'dip', pro ? 47 : 60, pro ? -20 : 10);
  dip.add(box(9.5, 4, 15, mat('#214e8e')));
  for (let i = 0; i < 6; i++) {
    dip.add(
      flat(box(4, 0.1, 1.5, dark, 0, 4, 2.25 * i - 5.625)),
      box(1.8, 1, 1.35, white, i ? 1 : -1, 4.1, 2.25 * i - 5.625),
    );
  }
  if (pro) {
    for (const x of [24, 37]) {
      group.add(box(11.8, 2, 4, dark, x, 0, -36));
      strip(group, 15, 0.7, x, 0.1, -33.6, 0.29, 0.26, 1, gold);
    }
    for (const z of [0, 17, 22]) passives(group, 53, 0, z, 12);
    group.add(box(13, 7, 10, dark, 66, 0, -23), box(7, 1, 7, chip, 52, 0, -7));
  } else {
    group.add(
      box(8, 1.1, 8, chip, -39, 0, 9),
      box(10, 1, 10, chip, 42, 0, 0),
      box(10, 8, 12, dark, 60, 0, -22),
    );
    for (const z of [3, 12, 15]) passives(group, -26, 0, z + 5, 9);
    for (const z of [-12, -9.5, -7]) passives(group, 42, 0, z, 8);
  }
}

export function megaHardware(board: MegaBoardId, parts: BoardPart[], top: number) {
  const group = new THREE.Group();
  group.position.y = top;
  const compact = board === 'tangconsole138k',
    pro = board === 'tangmega138kpro';
  som(group, board);
  extras(group, board);
  for (const part of parts) {
    const { id, x, z, w, d, h } = part;
    if (id.startsWith('led') || /^s\d$/.test(id)) continue;
    const body = at(group, id, x, z);
    switch (id) {
      case 'fpga':
        body.add(
          box(w, pro ? 1.1 : 2, d, pro ? mat('#244954') : chip, 0, 3.6, 0),
          flat(cylinder(0.3, 0.06, metal(), -w / 2 + 1, pro ? 4.7 : h, -d / 2 + 1)),
        );
        if (pro) body.add(box(11, 0.45, 11, steel, 0, 4.7, 0), box(10, 1.2, 10, dark, 0, 5.15, 0));
        print(
          body,
          w,
          d,
          h,
          [mark('GOWIN', 0, -1.35, pro ? 1.6 : 3.3), mark('GW5AST-138', 0, 1.6, pro ? 1 : 1.9)],
          '#b5b9bf',
        );
        break;
      case 'ddr0':
      case 'ddr1':
        body.add(box(w, h - 3.6, d, chip, 0, 3.6, 0));
        print(body, w, d, h, [mark('DDR3', 0, 0, 1.3)], '#9b9da1');
        break;
      case 'sfp0':
      case 'sfp1':
        body.add(
          box(w, h, d, steel),
          box(0.6, h - 1, d - 1, dark, -w / 2, 0.55, 0),
          box(0.7, 0.8, d - 3, gold, -w / 2, 2, 0),
        );
        for (const dz of [-3.9, 3.9]) strip(body, 10, 4, 0, h, dz, 1.7, 0.06, 1.8, dark);
        print(body, w, d, h, [mark(part.title, 0, 0, 2.45)], '#343746');
        break;
      case 'usb':
      case 'usb-otg':
        body.rotation.y = pro ? Math.PI : compact ? Math.PI / 2 : id === 'usb' ? 0 : -Math.PI / 2;
        usbSocket(body, 0, 0, 0, 'C');
        break;
      case 'usb-a':
        body.add(
          box(w, h, d, steel),
          box(w - 1, h - 1, 0.4, dark, 0, 0.5, -d / 2),
          box(w - 2, 0.9, 0.52, white, 0, 1.5, -d / 2),
        );
        for (const dx of [-3, 3]) body.add(flat(box(2, 0.06, 2.4, dark, dx, h, -1.5)));
        break;
      case 'ethernet':
        body.add(
          box(w, h, d, steel),
          box(0.6, 9, d - 2, dark, -w / 2, 1.2, 0),
          box(0.6, 2, 6, dark, -w / 2, 10.2, 0),
        );
        for (const dz of [-5, 5])
          body.add(box(1, 1, 1.7, mat(dz < 0 ? '#94bf63' : '#ebb840'), -w / 2, 10.7, dz));
        print(body, w, d, h, [mark('1 GbE', 0, 0, 2.5)], '#484b51');
        break;
      case 'hdmi':
      case 'hdmi-rx':
        body.rotation.y = pro ? Math.PI : Math.PI / 2;
        hdmi(body, pro ? part : { ...part, w: d, d: w });
        break;
      case 'jtag':
        body.add(box(w, h - 3.6, d, white, 0, 3.6, 0), box(w - 1, 0.08, d - 1, dark, 0, h, 0));
        break;
      case 'debug':
        body.add(box(w, h, d, chip));
        leadFrame(body, 0, 0, 0, w, d, 12);
        print(body, w, d, h, [mark('BL616', 0, 0, 1.25)], '#bab8b6');
        break;
    }
  }
  return group;
}
