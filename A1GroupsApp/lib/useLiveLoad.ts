import { useFocusEffect } from 'expo-router';
import { useCallback } from 'react';
import { onChange } from './saveStatus';

// Reconcile the visible list after writes without remounting the screen or its forms.
export function useLiveLoad(resources: string, load: (current: () => boolean) => Promise<void>) {
  useFocusEffect(useCallback(() => {
    let revision = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    function refresh() {
      const request = ++revision;
      void load(() => request === revision);
    }
    const unsubscribe = onChange(resource => {
      if (!resources.split(' ').includes(resource)) return;
      revision++;
      clearTimeout(timer);
      timer = setTimeout(refresh, 100);
    });
    refresh();
    return () => {
      revision++;
      clearTimeout(timer);
      unsubscribe();
    };
  }, [resources, load]));
}
