/* =============================================================================
 * 16 · RECORDER
 * -----------------------------------------------------------------------------
 * Captures the post-limiter master in real time and downloads a 16-bit WAV.
 *
 *   bars = 0   manual: from the click until ● is clicked again
 *   bars = N   exactly N bars, starting on the NEXT BAR LINE (if the transport
 *              is stopped it is started and the take begins with it). Tempo
 *              changes during the take are honoured (the end is a beat, not a time).
 *
 * Capture runs in the 'rec-tap' AudioWorklet (audio thread, no UI-jank dropouts);
 * ScriptProcessorNode is only a fallback. Every block carries its start time, so
 * the take is cropped sample-exactly to [tStart, tEnd).
 *
 * (MP3 would require bundling an encoder such as lamejs; WAV is lossless and
 *  imports into every DAW, so it is the default here.)
 * ==========================================================================*/
const rec = {
  on: false, node: null, sink: null, blocks: [],
  tStart: 0,            // audio time of the first recorded sample
  endBeat: null,        // bars mode: transport beat where the take ends
  tEnd: null,           // fixed end time (manual stop / transport stopped)
  startBar: 1, watchdog: null, offStop: null
};

/** Audio time at which the take should end (null = not known yet). */
function recEndTime() {
  if (rec.tEnd != null) return rec.tEnd;
  if (rec.endBeat != null && transport.playing) return transport.timeAt(rec.endBeat);
  return null;
}

/** A block of master audio starting at audio time t0 arrived. */
function recBlock(t0, L, R) {
  if (!rec.on) return;
  rec.blocks.push({ t0, L, R });
  const end = recEndTime();
  if (end != null && t0 + L.length / AC.sampleRate >= end) recFinish(end);
}

function recStartFn() {
  if (!AC) return;
  AC.resume();
  const bars = Math.max(0, Math.round(+$('#rbars').value) || 0);
  Object.assign(rec, { on: true, blocks: [], tEnd: null, endBeat: null });

  if (bars > 0) {
    if (!transport.playing) transport.play();
    const b = transport.beatAt(now() + .03);                 // a bar line we can still catch
    const startBeat = Math.ceil(b / 4 - 1e-9) * 4;
    rec.tStart   = transport.timeAt(startBeat);
    rec.endBeat  = startBeat + bars * 4;
    rec.startBar = startBeat / 4 + 1;
    /* transport stopped before the end: the take ends there */
    rec.offStop = transport.on('stop', () => { if (rec.on && rec.tEnd == null) rec.tEnd = now(); });
  } else {
    rec.tStart = now();
  }

  if (!rec.sink) { rec.sink = AC.createGain(); rec.sink.gain.value = 0; rec.sink.connect(AC.destination); }
  if (ENGINE.hasWorklet) {
    rec.node = new AudioWorkletNode(AC, 'rec-tap', { numberOfInputs: 1, numberOfOutputs: 1,
      outputChannelCount: [2], channelCount: 2, channelCountMode: 'explicit' });
    rec.node.port.onmessage = e => recBlock(e.data.f0 / AC.sampleRate, e.data.L, e.data.R);
  } else {
    const N = 4096;
    rec.node = AC.createScriptProcessor(N, 2, 2);
    rec.node.onaudioprocess = e => {
      /* input of this callback is the block that ends where playback of its output starts */
      recBlock(e.playbackTime - N / AC.sampleRate,
               new Float32Array(e.inputBuffer.getChannelData(0)),
               new Float32Array(e.inputBuffer.getChannelData(1)));
    };
  }
  ENGINE.masterAna.connect(rec.node);
  rec.node.connect(rec.sink);

  $('#rec').classList.add('on');
  toast(bars ? 'recording ' + bars + ' bar' + (bars > 1 ? 's' : '') + ' from bar ' + rec.startBar + '…'
             : 'recording… (click ● to stop)');
}

/** User clicked ● while recording: end the take now (waits for the last block). */
function recStopFn() {
  if (!rec.on) return;
  if (rec.tEnd == null) rec.tEnd = now();
  clearTimeout(rec.watchdog);                                  // blocks stop arriving if the context is suspended
  rec.watchdog = setTimeout(() => recFinish(rec.tEnd), 1000);
}

/** Stop capturing, crop to [tStart, tEnd) and download. */
function recFinish(tEnd) {
  if (!rec.on) return;
  rec.on = false;
  clearTimeout(rec.watchdog);
  if (rec.offStop) { rec.offStop(); rec.offStop = null; }
  try { ENGINE.masterAna.disconnect(rec.node); } catch (e) {}
  try { rec.node.disconnect(); } catch (e) {}
  if (rec.node.port) { try { rec.node.port.postMessage('stop'); } catch (e) {} }
  rec.node = null;
  $('#rec').classList.remove('on');

  const sr = AC.sampleRate;
  const i0 = Math.round(rec.tStart * sr), i1 = Math.round(tEnd * sr);
  const len = Math.max(0, i1 - i0);
  const L = new Float32Array(len), R = new Float32Array(len);
  for (const b of rec.blocks) {
    const f0 = Math.round(b.t0 * sr);
    for (let k = Math.max(0, i0 - f0); k < b.L.length; k++) {
      const o = f0 + k - i0;
      if (o >= len) break;
      L[o] = b.L[k]; R[o] = b.R[k];
    }
  }
  rec.blocks = [];
  if (!len) { toast('nothing recorded'); return; }

  downloadBlob(new Blob([encodeWavPCM(L, R, sr, 16)], { type: 'audio/wav' }),
               'modular-' + new Date().toISOString().replace(/[:.]/g, '-') + '.wav');
  toast((UIM.touch ? 'recorded ' : 'exported ') + (len / sr).toFixed(2) + 's WAV');
}

$('#rec').onclick = () => (rec.on ? recStopFn() : recStartFn());
