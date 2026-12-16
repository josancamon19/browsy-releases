// Small CDP client shared by the development command and the offline smoke test.
// Uses Node's built-in WebSocket. No package install or external driver.
import {setTimeout as delay} from 'node:timers/promises';

export async function until(sample, message, timeout = 12000, signal) {
  const deadline = Date.now() + timeout;
  let lastError;
  while (Date.now() < deadline) {
    signal?.throwIfAborted();
    let value;
    try { value = await sample(); }
    catch (error) { lastError = error; }
    signal?.throwIfAborted();
    if (value) return value;
    await delay(60);
  }
  throw new Error('Timed out waiting for ' + message, {cause:lastError});
}

export class DevTools {
  #ws;
  #next = 1;
  #waiting = new Map();
  onEvent = () => {};

  static async connect(url) {
    const conn = new DevTools();
    const ws = conn.#ws = new WebSocket(url);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => { ws.close(); reject(new Error('CDP connection timed out')); }, 5000);
      ws.onopen = () => { clearTimeout(timer); resolve(); };
      ws.onerror = () => { clearTimeout(timer); reject(new Error('CDP connection failed')); };
    });
    ws.onmessage = event => {
      const packet = JSON.parse(event.data);
      if (packet.method) { conn.onEvent(packet); return; }
      const waiter = conn.#waiting.get(packet.id);
      if (!waiter) return;
      clearTimeout(waiter.timer);
      conn.#waiting.delete(packet.id);
      if (packet.error) waiter.reject(new Error(packet.error.message));
      else waiter.resolve(packet.result);
    };
    ws.onclose = () => {
      for (const waiter of conn.#waiting.values()) {
        clearTimeout(waiter.timer);
        waiter.reject(new Error('CDP disconnected'));
      }
      conn.#waiting.clear();
    };
    return conn;
  }

  send(method, params = {}, timeout = 10000) {
    const id = this.#next++;
    if (this.#ws.readyState !== WebSocket.OPEN) throw new Error('No debugging connection');
    return new Promise((resolve,reject) => {
      const timer = setTimeout(() => {
        this.#waiting.delete(id);
        reject(new Error(method + ' did not respond'));
      }, timeout);
      this.#waiting.set(id,{resolve,reject,timer});
      this.#ws.send(JSON.stringify({id,method,params}));
    });
  }

  // Read the page's policy without running page code, asking for access
  // or enumerating devices. A policy can allow a request that macOS denies.
  async mediaPolicy(frameId) {
    const snapshot=async()=>{
      const {frameTree}=await this.send('Page.getFrameTree');
      const nodes=[frameTree];
      for(const {frame,childFrames} of nodes) {
        if(frameId===undefined || frame.id===frameId)return frame;
        if(childFrames)nodes.push(...childFrames);
      }
      throw Error('Frame not found in this target');
    };
    const before=await snapshot();
    const {states}=await this.send('Page.getPermissionsPolicyState',{frameId:before.id});
    const after=await snapshot();
    if(before.id!==after.id || before.loaderId!==after.loaderId)
      throw Error('Page changed during the policy check');
    const allowed=name=>states.find(s=>s.feature===name)?.allowed??null;
    return {context:before.secureContextType??null,camera:allowed('camera'),
      microphone:allowed('microphone'),displayCapture:allowed('display-capture')};
  }

  async evaluate(expression, options = {}) {
    const {result,exceptionDetails} = await this.send('Runtime.evaluate', {
      expression, returnByValue:true, awaitPromise:true, ...options
    });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  }

  close() { this.#ws.close(); }
}
