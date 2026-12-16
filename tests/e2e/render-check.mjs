// Run in a regular tab, without opening a debugging socket or inspecting
// another page. The caller supplies a fresh path for each acknowledgement.
export function renderCheck(reply,{close=false,reportPermission=false}={}) {
  return `<!doctype html><html><head><meta charset="utf-8"><title>Browsy</title>
  <style>
    :root { color-scheme:light dark }
    body { min-height:100vh;display:grid;place-items:center;margin:0;font:15px system-ui }
    main { text-align:center }
    canvas { display:block;margin:auto;width:137px;height:2px }
  </style></head><body>
  <main><p>Checking Browsy…</p><canvas width="1" height="1"></canvas></main>
  <script>
    (async () => {
      ${reportPermission?"const permission=Notification.permission;":""}
      const canvas=document.querySelector('canvas');
      const gl=canvas.getContext('webgl2');
      if (!gl) throw Error('WebGL 2');
      gl.clearColor(0.25,0.5,0.75,1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      const pixel=new Uint8Array(4);
      gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);
      if (![64,128,191,255].every((v,i)=>Math.abs(pixel[i]-v)<=2)) throw Error('GL readback');
      if (getComputedStyle(document.body).display!=='grid' || canvas.offsetWidth!==137)
        throw Error('CSS layout');
      const response=await fetch(${JSON.stringify(reply)},{
        method:'POST',cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer',
        ${reportPermission?"headers:{'x-notification-permission':permission}":""}
      });
      if (!response.ok) throw Error('loopback request');
      document.querySelector('p').textContent='Browsy is ready. You can close this tab.';
      document.title=await response.text();
      ${close ? 'window.close();' : ''}
    })().catch(error => {
      document.querySelector('p').textContent='Check failed. '+error.message;
      document.title='Rendering check failed';
    });
  </script></body></html>`;
}
