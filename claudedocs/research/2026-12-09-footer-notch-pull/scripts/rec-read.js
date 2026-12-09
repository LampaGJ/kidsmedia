/* @pocTriage spike: iOS Simulator probe for the calm refresh (#45); event recorder lives in the local test hook only; no secrets */
(async()=>{await new Promise(r=>setTimeout(r,4500));return sessionStorage.getItem('__rec')})()
