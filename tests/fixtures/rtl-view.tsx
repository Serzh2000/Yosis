import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import '@fontsource-variable/golos-text/index.css';
import '@fontsource-variable/jetbrains-mono/index.css';
import '../../src/styles.css';
import '../../src/design.css';
import '../../src/mobile.css';
import { loadLanguage } from '../../src/lib/i18n';
import { Schematic } from '../../src/components/Schematic';
import type { YosysNetlist } from '../../shared/types';
import { inspectSchematic } from '../../e2e/rtl-geometry';

const root = createRoot(document.getElementById('root')!);
let sequence = 0;
await loadLanguage();
document.documentElement.dataset.theme =
  new URLSearchParams(location.search).get('theme') ?? 'light';

// Remount for each fixture so neither the previous ELK result nor a previous zoom can be sampled.
Object.assign(window, {
  inspectSchematic,
  drawModule({ rtl, top }: { rtl: YosysNetlist; top: string }) {
    flushSync(() =>
      root.render(
        <Schematic
          key={++sequence}
          allowPresentation
          netlist={rtl}
          moduleName={top}
          onSelectCell={() => {}}
        />,
      ),
    );
  },
});
