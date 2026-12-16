// A minimal WebAssembly function with signature (i32, i32) -> i32.
const bytes=Uint8Array.of(
  0,97,115,109,1,0,0,0,1,7,1,96,2,127,127,1,127,
  3,2,1,0,7,7,1,3,109,117,108,0,0,10,9,1,7,0,32,0,32,1,108,11
);
const {instance}=await WebAssembly.instantiate(bytes);
export function compute(a,b) {
  return instance.exports.mul(a,b);
}
