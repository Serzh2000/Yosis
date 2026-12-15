import { t } from './i18n';
/** Plain-language decoding of the names printed next to a package pin. */
export interface PinTerm {
  term: string;
  text: string;
}

const sides: Record<string, string> = {
  L: t('левой'),
  R: t('правой'),
  T: t('верхней'),
  B: t('нижней'),
};

/** IOL47A → side, position and which half of the pair. Unknown shapes return null. */
export function explainPad(io: string): PinTerm | null {
  const match = /^IO([LRTB])(\d+)([A-H])?$/.exec(io);
  if (!match) return null;
  const [, side, index, half] = match;
  const pair =
    half === 'A'
      ? ` ${t('Буква A — первый вывод пары (в дифференциальной паре это «плюс»).')}`
      : half === 'B'
        ? ` ${t('Буква B — второй вывод пары (в дифференциальной паре это «минус»).')}`
        : '';
  return {
    term: io,
    text: `${t('Имя площадки внутри кристалла: IO — вывод ввода-вывода, {side} — он на {sideName} стороне кристалла, {index} — номер ячейки вдоль этой стороны.', { side, sideName: sides[side], index })}${pair} ${t('Это имя встречается в отчётах размещения.')}`,
  };
}

// GW5AST-138 Pin Definitions, UG986E, pp. 2–4.
// https://cdn.gowinsemi.com.cn/UG986E.pdf
const exact: Record<string, string> = {
  CFGBVS: t('Выбор диапазона напряжения банка конфигурации.'),
  DOUT_CSO_B: t('Передача данных или выбор следующей ПЛИС при загрузке цепочки микросхем.'),
  EMCCLK: t('Внешний источник такта для загрузки конфигурации в ведущем режиме.'),
  PUDC_B: t(
    'При загрузке ноль включает слабую подтяжку GPIO, единица переводит их в высокоимпедансное состояние.',
  ),
  RDWR: t('В режиме CPU единица означает чтение из ПЛИС, ноль — запись в неё.'),
  SSPI_CLK: t('Тактовый вход при загрузке по SSPI или QSSPI.'),
  VREF: t('Опорное напряжение для входов банка.'),
  MCKTEST: t('Служебная метка такта в базе выводов. Сверьтесь с документацией вашей ревизии.'),
  JTAGSEL_N: t('Выбор режима JTAG. Низкий уровень включает интерфейс отладчика.'),
  READY: t('Готовность ПЛИС к загрузке конфигурации.'),
  DONE: t('Признак завершения загрузки конфигурации.'),
  SI: t('Вход данных при загрузке конфигурации по SPI.'),
  SPMI_EN: t('Разрешение работы интерфейса управления питанием SPMI.'),
  VCCEN: t('Управление режимом сна через интерфейс питания SPMI.'),
  SPMI_CLK: t('Внешний низкочастотный такт интерфейса питания SPMI.'),
  SPMI_SCLK: t('Линия синхронизации обмена по шине SPMI.'),
  SPMI_SDATA: t('Линия данных шины SPMI.'),
  TMS: t(
    'JTAG, выбор режима. По линиям JTAG отладчик загружает схему в ПЛИС, поэтому занимать этот вывод своей схемой нельзя.',
  ),
  TCK: t('JTAG, тактовый сигнал загрузки. Занят отладчиком платы.'),
  TDI: t('JTAG, данные от отладчика в ПЛИС. Занят отладчиком платы.'),
  TDO: t('JTAG, данные из ПЛИС в отладчик. Занят отладчиком платы.'),
  RECONFIG_N: t(
    'Перезапуск конфигурации: низкий уровень заставляет ПЛИС заново загрузить схему из памяти. Суффикс _N значит «активен при 0».',
  ),
  MODE0: t('Выбор способа загрузки схемы при включении питания (младший бит).'),
  MODE1: t('Бит 1 выбора способа загрузки при включении питания.'),
  MODE2: t('Бит 2 выбора способа загрузки при включении питания.'),
  CCLK: t('Тактовый сигнал интерфейса конфигурации.'),
  CSI_B: t('Вход выбора микросхемы при конфигурации, активен при 0.'),
  CSO_B: t('Выход выбора следующей микросхемы в цепочке конфигурации, активен при 0.'),
  RDWR_B: t('Выбор чтения или записи при конфигурации.'),
  MOSI: t('Передача данных от ведущего устройства SPI к ведомому.'),
  MISO: t('Передача данных от ведомого устройства SPI к ведущему.'),
  SSPI_WPN: t('Линия интерфейса SPI. В режиме QSSPI принимает данные конфигурации.'),
  SCL: t('Тактовый сигнал шины I²C.'),
  SDA: t('Линия данных шины I²C.'),
  SCLK: t('Тактовый сигнал последовательной загрузки конфигурации.'),
  DIN: t('Вход данных последовательной загрузки конфигурации.'),
  DOUT: t('Выход данных конфигурации для следующей микросхемы в цепочке.'),
  CLKHOLD_N: t('Приостановка тактового сигнала загрузки. Суффикс _N значит «активен при 0».'),
  WE_N: t('Разрешение записи при параллельной загрузке. Суффикс _N значит «активен при 0».'),
  SSPI_CS_N: t(
    'Выбор микросхемы, когда схему загружает внешнее устройство по SPI. Суффикс _N значит «активен при 0».',
  ),
  SO: t('Выход данных при загрузке по SPI от внешнего устройства.'),
  FASTRD_N: t('Выбор быстрого чтения флеш-памяти при загрузке. Суффикс _N значит «активен при 0».'),
  MCLK: t('Тактовый сигнал флеш-памяти, из которой ПЛИС читает схему при включении.'),
  MCS_N: t(
    'Выбор флеш-памяти, из которой ПЛИС читает схему при включении. Суффикс _N значит «активен при 0».',
  ),
  MO: t('Данные от ПЛИС к флеш-памяти конфигурации.'),
  MI: t('Данные от флеш-памяти конфигурации к ПЛИС.'),
};

/** Special function printed after the pad name, e.g. GCLKT_6 or LPLL2_T_FB. */
export function explainFunction(name: string): PinTerm {
  if (exact[name]) return { term: name, text: exact[name] };
  let match = /^ADCINCK(\d+)$/.exec(name);
  if (match) return { term: name, text: t('Выделенный тактовый вход АЦП №{n}.', { n: match[1] }) };
  if (/^(?:CLK|FB)TEST_[LR]\d+$/.test(name))
    return {
      term: name,
      text: name.startsWith('FB')
        ? t('Служебная метка проверки обратной связи PLL.')
        : t('Служебная метка проверки тактового сигнала.'),
    };
  match = /^([MS])GCLK([TC])_(\d+)$/.exec(name);
  if (match) {
    const scope =
      match[1] === 'M'
        ? t('Выделенный тактовый вход №{n} для нескольких тактовых областей.', { n: match[3] })
        : t('Выделенный тактовый вход №{n} для одной тактовой области.', { n: match[3] });
    return {
      term: name,
      text:
        scope +
        ' ' +
        (match[2] === 'T'
          ? t('T — прямой вывод пары (на него подают обычный такт).')
          : t('C — парный инверсный вывод; с обычным тактом не используется.')),
    };
  }
  match = /^GCLK([TC])_(\d+[AB]?)$/.exec(name);
  if (match)
    return {
      term: name,
      text: `${t('Вход глобальной тактовой сети №{n}. Такт, поданный сюда, доходит до всех регистров почти одновременно.', { n: match[2] })} ${match[1] === 'T' ? t('T — прямой вывод пары (на него подают обычный такт).') : t('C — парный инверсный вывод; с обычным тактом не используется.')}`,
    };
  match = /^(?:MI|SSI)([0-3])$/.exec(name);
  if (match)
    return {
      term: name,
      text: t('Линия данных {n} интерфейса SPI для конфигурации.', { n: match[1] }),
    };
  match = /^([LRTB])PLL(\d?)_([TC])_(IN|FB)(\d)$/.exec(name);
  if (match)
    return {
      term: name,
      text: t('PLL на {side} стороне кристалла, {role} №{n}.', {
        side: sides[match[1]],
        role: match[4] === 'IN' ? t('вход опорного такта') : t('вход обратной связи'),
        n: match[5],
      }),
    };
  match = /^([LR])PLL_([TC])_IN$/.exec(name);
  if (match)
    return {
      term: name,
      text: t('Вход опорного такта PLL на {side} стороне кристалла, {polarity} вывод пары.', {
        side: match[1] === 'L' ? t('левой') : t('правой'),
        polarity: match[2] === 'T' ? t('прямой') : t('инверсный'),
      }),
    };
  match = /^([LR])PLL(\d)_([TC])_(IN|FB)$/.exec(name);
  if (match)
    return {
      term: name,
      text: t(
        'Вывод умножителя частоты PLL №{n} на {side} стороне: {role}, {polarity} вывод пары. Пока PLL не используется, это обычный вывод.',
        {
          n: match[2],
          side: match[1] === 'L' ? t('левой') : t('правой'),
          role: match[4] === 'IN' ? t('вход опорного такта') : t('вход обратной связи'),
          polarity: match[3] === 'T' ? t('прямой') : t('инверсный'),
        },
      ),
    };
  match = /^D(0?\d|[12]\d|3[01])$/.exec(name);
  if (match)
    return {
      term: name,
      text: t('Линия данных {n} при параллельной загрузке схемы. После загрузки — обычный вывод.', {
        n: Number(match[1]),
      }),
    };
  return {
    term: name,
    text: t('Специальная функция вывода. Подробности есть в документации кристалла.'),
  };
}

export interface PinNaming {
  number: number;
  io?: string;
  functions: string[];
  label: string;
  hint?: string;
  reserved: boolean;
}

/** Everything written next to one pin, each word with its meaning. */
export function explainPin(pin: PinNaming, role?: string, signal?: string): PinTerm[] {
  const terms: PinTerm[] = [];
  if (signal)
    terms.push({
      term: signal,
      text: t('Сигнал вашего проекта, назначенный на этот вывод в файле .cst.'),
    });
  if (role && !pin.functions.includes(role))
    terms.push({ term: role, text: [pin.label, pin.hint].filter(Boolean).join(' · ') });
  if (!pin.io) {
    terms.push({
      term: t('питание'),
      text: t(
        'Вывод питания, земли или служебный. К нему нельзя подключить сигнал схемы. Назначение указано в документации кристалла.',
      ),
    });
    return terms;
  }
  const pad = explainPad(pin.io);
  if (pad) terms.push(pad);
  for (const name of pin.functions) terms.push(explainFunction(name));
  if (!pin.functions.length && !role)
    terms.push({
      term: t('свободный вывод'),
      text: t(
        'У вывода нет особой функции. Прежде чем назначать сигнал, проверьте по схеме платы, куда он выведен.',
      ),
    });
  return terms;
}
