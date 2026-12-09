import type { PlacedCell, PlacementTile } from '../../shared/physical';
import { FF_SLOTS, LUT_SLOTS, chipLayers, slotName } from '../lib/chip-map';
import { describeCell, tileKind, visibleName } from '../lib/chip-cells';
import { countLabel, t } from '../lib/i18n';
import { HelpTrigger } from './HelpCard';
import './chip-map.css';

const layerColor = Object.fromEntries(chipLayers.map((layer) => [layer.id, layer.color]));

/** The slots of a logic tile as a small picture: which of the 8 LUT and 6 flip-flops are used. */
function SlotMap({ cells }: { cells: PlacedCell[] }) {
  const bySlot = new Map(cells.map((cell) => [slotName(cell), cell] as const));
  const group = (title: string, names: string[]) => (
    <div className="chip-slot-group">
      <small>{title}</small>
      <div className="chip-slot-row">
        {names.map((name) => {
          const cell = bySlot.get(name);
          const about = cell ? describeCell(cell) : null;
          return (
            <i
              key={name}
              className={cell ? 'used' : ''}
              style={cell ? { background: layerColor[about!.layer] } : undefined}
              title={cell ? `${name}: ${about!.title}` : `${name}: ${t('свободно')}`}
            />
          );
        })}
      </div>
    </div>
  );
  return (
    <div className="chip-slots" aria-label={t('Занятость ячеек тайла')}>
      {group(t('Таблицы LUT'), LUT_SLOTS)}
      {group(t('Триггеры'), FF_SLOTS)}
    </div>
  );
}

function CellCard({ cell }: { cell: PlacedCell }) {
  const about = describeCell(cell);
  const name = visibleName(cell);
  return (
    <li className="chip-cell-card" style={{ ['--cell-color' as string]: layerColor[about.layer] }}>
      <div className="chip-cell-head">
        <strong>{about.title}</strong>
        {about.auto && (
          <em title={t('Элемент добавлен инструментами, в вашем коде его нет')}>{t('авто')}</em>
        )}
      </div>
      <p>{about.role}</p>
      <dl>
        {name && (
          <div>
            <dt>{t('В коде')}</dt>
            <dd title={cell.name}>{name}</dd>
          </div>
        )}
        {cell.hierarchy && cell.hierarchy !== 'top' && (
          <div>
            <dt>{t('Модуль')}</dt>
            <dd>{cell.hierarchy}</dd>
          </div>
        )}
        <div>
          <dt>{t('Место')}</dt>
          <dd>
            <code>{slotName(cell)}</code>
          </dd>
        </div>
        <div>
          <dt>{t('Тип')}</dt>
          <dd>
            <HelpTrigger className="chip-cell-type" topic={{ kind: 'primitive', type: cell.type }}>
              {cell.type}
            </HelpTrigger>
          </dd>
        </div>
      </dl>
    </li>
  );
}

export function ChipTileInfo({ tile, edge }: { tile: PlacementTile; edge: boolean }) {
  const kind = tileKind(tile, edge);
  const logic =
    !edge && tile.cells.some((cell) => cell.category === 'LUT' || cell.category === 'FF');
  return (
    <div className="chip-tile-info">
      <div className="chip-tile-kind">
        <strong>{kind.title}</strong>
        <small>{kind.hint}</small>
      </div>
      {logic && <SlotMap cells={tile.cells} />}
      <p className="chip-tile-count">
        {countLabel(tile.cells.length, ['ячейка', 'ячейки', 'ячеек'])}
        {tile.routingPips > 0 && (
          <>
            {' · '}
            {t('Включено связей: {count}', { count: tile.routingPips })}
          </>
        )}
      </p>
      <ul className="chip-cell-cards">
        {tile.cells.slice(0, 60).map((cell) => (
          <CellCard key={cell.name} cell={cell} />
        ))}
      </ul>
      {tile.cells.length > 60 && (
        <small>{t('Показаны первые 60 из {count}.', { count: tile.cells.length })}</small>
      )}
    </div>
  );
}

/** Nothing picked yet: how to read the map, so the first click has a meaning. */
export function ChipMapGuide() {
  return (
    <div className="chip-guide">
      <ol>
        <li>
          <span className="chip-guide-num">1</span>
          <span>
            {t('Кристалл — сетка тайлов. Цветные — те, где стоит часть вашей схемы; тёмные пусты.')}
          </span>
        </li>
        <li>
          <span className="chip-guide-num">2</span>
          <span>
            {t(
              'В тайле логики 8 таблиц LUT и 6 триггеров. Чем больше слотов занято, тем насыщеннее цвет.',
            )}
          </span>
        </li>
        <li>
          <span className="chip-guide-num">3</span>
          <span>{t('Нажмите на цветной тайл: покажем, что в нём стоит и зачем.')}</span>
        </li>
      </ol>
      <ul className="chip-guide-legend">
        {chipLayers
          .filter((layer) => layer.id !== 'routing')
          .map((layer) => (
            <li key={layer.id}>
              <i style={{ background: layer.color }} />
              {layer.label}
            </li>
          ))}
      </ul>
    </div>
  );
}
