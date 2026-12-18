import { useEffect, useMemo, useState } from 'react';

// Charger les détails uniquement quand ils sont visibles. Une ancienne version
// d'Orbit renvoie la liste des appareils et seulement l'état des interrupteurs.
export function usePhoneConnections(device, visible) {
  const [snapshot, setSnapshot] = useState(null);
  useEffect(() => {
    if (!visible || !device?.serial) return undefined;
    let stopped = false;
    let pending = false;
    const refresh = async () => {
      if (pending || document.hidden) return;
      pending = true;
      try {
        const result = await window.electronAPI.phone.connections(device.serial);
        const legacy = result?.devices?.find((d) => d.serial === device.serial);
        if (!stopped) setSnapshot({ device, connections: result?.connections, legacy });
      } catch {
        if (!stopped) setSnapshot(null);
      } finally {
        pending = false;
      }
    };
    refresh();
    const timer = setInterval(refresh, 15000);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      stopped = true;
      clearInterval(timer);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [device, visible]);

  return useMemo(() => {
    if (!device || snapshot?.device !== device) return device;
    const { connections, legacy } = snapshot;
    return {
      ...device, connections,
      wifiEnabled: connections?.wifi?.enabled ?? legacy?.wifiEnabled ?? device.wifiEnabled,
      bluetoothEnabled: connections?.bluetooth?.enabled ?? legacy?.bluetoothEnabled ?? device.bluetoothEnabled,
    };
  }, [snapshot, device]);
}
