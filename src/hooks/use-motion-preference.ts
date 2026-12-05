"use client";

import { useCallback, useEffect, useState } from "react";

import {
  applyMotion,
  deviceReducesMotion,
  readMotionPreference,
  writeMotionPreference,
  type MotionPreference,
} from "@/lib/layout/motion-pref";

export function useMotionPreference() {
  const [preference, setPreferenceState] = useState<MotionPreference>("system");
  const [deviceReduces, setDeviceReduces] = useState(false);

  useEffect(() => {
    setPreferenceState(readMotionPreference());
    setDeviceReduces(deviceReducesMotion());
  }, []);

  const setPreference = useCallback((pref: MotionPreference) => {
    writeMotionPreference(pref);
    applyMotion(pref);
    setPreferenceState(pref);
    setDeviceReduces(deviceReducesMotion());
  }, []);

  return { preference, deviceReduces, setPreference };
}
