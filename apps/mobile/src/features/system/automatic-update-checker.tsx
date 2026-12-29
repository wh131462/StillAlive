import { useEffect, useRef } from 'react';
import { useAndroidUpdate } from './android-update-provider';

export function AutomaticUpdateChecker() {
  const checked = useRef(false);
  const { check } = useAndroidUpdate();

  useEffect(() => {
    if (checked.current) return;
    checked.current = true;
    check({ silent: true });
  }, [check]);

  return null;
}
