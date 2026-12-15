import {
  EMPTY_STATS,
  buildEventoAsistencia,
  buildAsistenciaStats,
  buildCuadrillaStats,
  isCachedStats,
  type EventoRef,
} from '../stats';

const evento = (id: string, titulo = `Evento ${id}`, fecha = '2026-03-01T18:00:00Z'): EventoRef => ({
  id,
  titulo,
  fecha_inicio: fecha,
});

const rows = (presentes: number, otros = 0, otrosEstado = 'ausente') => [
  ...Array.from({ length: presentes }, () => ({ estado: 'presente' })),
  ...Array.from({ length: otros }, () => ({ estado: otrosEstado })),
];

describe('buildEventoAsistencia', () => {
  it('S4: devuelve null para un evento sin filas de asistencia', () => {
    expect(buildEventoAsistencia(evento('e1'), [])).toBeNull();
  });

  it('S5: presentes cuenta solo estado=presente; registrados es el total de filas', () => {
    const res = buildEventoAsistencia(
      evento('e1'),
      rows(29, 18).concat(rows(0, 1, 'justificado'), rows(0, 1, 'justificada'))
    );
    // 29 presente + 18 ausente + 1 justificado + 1 justificada = 49 filas
    expect(res).toMatchObject({ presentes: 29, registrados: 49 });
  });

  it('S5: porcentaje redondea presentes/registrados*100', () => {
    // 3/5 = 60% exacto
    expect(buildEventoAsistencia(evento('e1'), rows(3, 2))!.porcentaje).toBe(60);
    // 22/47 = 46.8 → 47
    expect(buildEventoAsistencia(evento('e2'), rows(22, 25))!.porcentaje).toBe(47);
    // 21/47 = 44.68 → 45
    expect(buildEventoAsistencia(evento('e3'), rows(21, 26))!.porcentaje).toBe(45);
  });

  it('propaga id, titulo y fecha del evento al bloque', () => {
    const res = buildEventoAsistencia(evento('e9', 'Rosario de la Amargura', '2026-03-13T18:00:00Z'), rows(1, 1));
    expect(res).toMatchObject({
      eventoId: 'e9',
      titulo: 'Rosario de la Amargura',
      fechaInicio: '2026-03-13T18:00:00Z',
    });
  });
});

describe('buildAsistenciaStats', () => {
  const ev = (id: string, presentes: number, registrados: number) =>
    buildEventoAsistencia(evento(id), rows(presentes, registrados - presentes))!;

  it('S6: el bloque general es la media de los porcentajes, todos pesan igual', () => {
    // Un evento 1/1 (100%) y otro 2/100 (2%) pesan igual: media = 51,
    // no el agregado 3/101 (3%).
    const porEvento = [ev('a', 1, 1), ev('b', 2, 100)];
    const res = buildAsistenciaStats(porEvento);
    expect(res.porcentaje).toBe(51);
  });

  it('S6: media con datos de referencia 46/60/60/66 → 58', () => {
    // 21.62→46: 22/47≈47; usar porcentajes directos construyendo bloques a mano
    const porEvento = [
      { eventoId: '1', titulo: 'a', fechaInicio: '2026-01-01', presentes: 22, registrados: 47, porcentaje: 46 },
      { eventoId: '2', titulo: 'b', fechaInicio: '2026-01-02', presentes: 28, registrados: 47, porcentaje: 60 },
      { eventoId: '3', titulo: 'c', fechaInicio: '2026-01-03', presentes: 28, registrados: 47, porcentaje: 60 },
      { eventoId: '4', titulo: 'd', fechaInicio: '2026-01-04', presentes: 31, registrados: 47, porcentaje: 66 },
    ];
    // (46+60+60+66)/4 = 58
    expect(buildAsistenciaStats(porEvento).porcentaje).toBe(58);
  });

  it('acumula presentes y registrados sumando los eventos', () => {
    const res = buildAsistenciaStats([ev('a', 3, 5), ev('b', 2, 4)]);
    expect(res.presentes).toBe(5);
    expect(res.registrados).toBe(9);
    expect(res.porEvento).toHaveLength(2);
  });

  it('sin eventos: ceros y array vacío (degradación sin temporada)', () => {
    expect(buildAsistenciaStats([])).toEqual({
      presentes: 0,
      registrados: 0,
      porcentaje: 0,
      porEvento: [],
    });
  });
});

describe('buildCuadrillaStats', () => {
  it('S7: altas=activo, bajas=baja, total=todas las filas de la temporada', () => {
    const members = [
      ...Array.from({ length: 38 }, () => ({ estado: 'activo' })),
      ...Array.from({ length: 10 }, () => ({ estado: 'baja' })),
    ];
    expect(buildCuadrillaStats(members)).toEqual({ altas: 38, bajas: 10, total: 48 });
  });

  it('sin filas devuelve ceros', () => {
    expect(buildCuadrillaStats([])).toEqual({ altas: 0, bajas: 0, total: 0 });
  });

  it('filas con estado nulo o desconocido solo suman al total', () => {
    expect(
      buildCuadrillaStats([{ estado: 'activo' }, { estado: null }, { estado: 'otro' }])
    ).toEqual({ altas: 1, bajas: 0, total: 3 });
  });
});

describe('isCachedStats', () => {
  it('rechaza la forma anterior del cache (asistencias sin porEvento)', () => {
    expect(
      isCachedStats({
        totalCostaleros: 47,
        eventosPendientes: 2,
        asistencias: { total: 47, presentes: 29, porcentaje: 62 },
      })
    ).toBe(false);
  });

  it('rechaza null/undefined/primitivos', () => {
    expect(isCachedStats(null)).toBe(false);
    expect(isCachedStats(undefined)).toBe(false);
    expect(isCachedStats('stats')).toBe(false);
  });

  it('acepta la nueva forma', () => {
    expect(isCachedStats(EMPTY_STATS)).toBe(true);
    expect(
      isCachedStats({
        eventosPendientes: 3,
        asistencias: {
          presentes: 10,
          registrados: 20,
          porcentaje: 50,
          porEvento: [
            { eventoId: 'x', titulo: 't', fechaInicio: 'f', presentes: 1, registrados: 2, porcentaje: 50 },
          ],
        },
        cuadrilla: { altas: 1, bajas: 2, total: 3 },
      })
    ).toBe(true);
  });

  it('EMPTY_STATS es cero en todo y sin bloques por evento', () => {
    expect(EMPTY_STATS.eventosPendientes).toBe(0);
    expect(EMPTY_STATS.asistencias.porcentaje).toBe(0);
    expect(EMPTY_STATS.asistencias.porEvento).toEqual([]);
    expect(EMPTY_STATS.cuadrilla).toEqual({ altas: 0, bajas: 0, total: 0 });
  });
});
