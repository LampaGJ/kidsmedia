// The state of the three tiles on /secure (#54): shield (http or https), motion, camera. ONE pure function, no DOM, no browser globals: the page reads the browser and passes the facts in,
// and tests/lib.test.mjs asserts every row of the table. The page (secure.html) imports this file and nothing of the app.
//
// Inputs (all plain values):
//   isSecureContext   window.isSecureContext
//   hasMotionApi      DeviceMotionEvent or DeviceOrientationEvent exists
//   hasRequestPermission  DeviceMotionEvent.requestPermission is a function (iOS asks)
//   motionSeen        a devicemotion event with real data arrived in this page
//   motionPermission  'granted' | 'denied' | 'prompt' | null (null: not asked yet or unknown)
//   hasGetUserMedia   navigator.mediaDevices.getUserMedia is a function
//   cameraState       'granted' | 'denied' | 'prompt' | null (null: the permissions query is missing or threw: treated as 'prompt')
// Output: { shield, motion, camera }, each { state: 'red' | 'orange' | 'green', word, tap, hint }.
//   red = unavailable or denied, orange = available but not switched on, green = on. tap: 'ask' (orange: the tap asks the iPad), 'explain' (red: the tap shows the hint), 'none' (green).
export const HINT_HTTPS = 'Open this page at https://kidsmedia.local after step 3.';
export const HINT_CAMERA_DENIED = 'Settings > Safari > Camera, or the AA menu > Website Settings.';
export const HINT_MOTION_DENIED = 'Close Safari, open this page again, then tap Motion.';
export const HINT_NO_MOTION = 'This device has no motion sensor.';
export const HINT_NO_CAMERA = 'This browser cannot use the camera.';
export const NOTE_CAMERA_ASK = 'Only asks permission. Nothing is recorded.';

const red = (word, hint) => ({ state: 'red', word, tap: 'explain', hint });
const orange = (word) => ({ state: 'orange', word, tap: 'ask', hint: '' });
const green = (word) => ({ state: 'green', word, tap: 'none', hint: '' });

export function secureState(i) {
  const secure = !!i.isSecureContext;
  const shield = secure ? green('https') : red('http', HINT_HTTPS);
  let motion;
  if (i.motionPermission === 'denied') motion = red('Motion Denied', HINT_MOTION_DENIED);
  else if (!secure) motion = red('Motion Unavailable', HINT_HTTPS);
  else if (!i.hasMotionApi) motion = red('Motion Unavailable', HINT_NO_MOTION);
  else if (i.motionSeen || i.motionPermission === 'granted') motion = green('Motion On');
  else if (i.hasRequestPermission) motion = orange('Motion Off');
  else motion = red('Motion Unavailable', HINT_NO_MOTION);      // an api, nothing to ask and no data: no sensor here (a computer)
  let camera;
  if (i.cameraState === 'denied') camera = red('Camera Denied', HINT_CAMERA_DENIED);
  else if (!secure) camera = red('Camera Unavailable', HINT_HTTPS);
  else if (!i.hasGetUserMedia) camera = red('Camera Unavailable', HINT_NO_CAMERA);
  else if (i.cameraState === 'granted') camera = green('Camera On');
  else camera = orange('Camera Off');                            // 'prompt', or unknown
  return { shield, motion, camera };
}
