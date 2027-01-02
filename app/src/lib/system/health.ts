// DARKLINK — صحة النظام: تنبيه قبل ما المشكلة تكبر.
// حدود حذرة على الخطة المجانية: تحذير بدري، وخطر قبل السقف.
export type HealthMetrics = {
  dbUsedMb: number;
  dbLimitMb: number;
  connections: number;
  connectionLimit: number;
  realtimeConcurrent: number;
};

export type HealthAlert = { level: 'warn' | 'critical'; code: string };

export function evaluateHealth(m: HealthMetrics): {
  status: 'ok' | 'warn' | 'critical';
  alerts: HealthAlert[];
} {
  const alerts: HealthAlert[] = [];
  const dbRatio = m.dbLimitMb > 0 ? m.dbUsedMb / m.dbLimitMb : 0;
  if (dbRatio >= 0.9) alerts.push({ level: 'critical', code: 'db_full' });
  else if (dbRatio >= 0.7) alerts.push({ level: 'warn', code: 'db_growing' });

  const connRatio =
    m.connectionLimit > 0 ? m.connections / m.connectionLimit : 0;
  if (connRatio >= 0.85)
    alerts.push({ level: 'critical', code: 'connections_full' });
  else if (connRatio >= 0.65)
    alerts.push({ level: 'warn', code: 'connections_growing' });

  // سقف Realtime على الخطة المجانية حوالي 200 متزامن.
  if (m.realtimeConcurrent >= 180)
    alerts.push({ level: 'critical', code: 'realtime_full' });
  else if (m.realtimeConcurrent >= 150)
    alerts.push({ level: 'warn', code: 'realtime_growing' });

  const status = alerts.some((a) => a.level === 'critical')
    ? 'critical'
    : alerts.length > 0
      ? 'warn'
      : 'ok';
  return { status, alerts };
}
