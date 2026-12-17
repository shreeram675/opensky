const $ = (id) => document.getElementById(id);
const input = $("prompt");
const defaultPrompt = input.placeholder;
let wording;
let spoken = "";
let hint = defaultPrompt;
function preview(text) {
  spoken = text;
  input.placeholder = spoken || hint;
}
function applyLanguage(settings) {
  const entry = settings.languages.find((l) => l.id === settings.language);
  wording = entry?.status;
  input.lang = $("answer").lang = entry?.id || "";
  hint =
    entry?.examples && entry.id !== "en"
      ? "“" + entry.examples[0] + "”"
      : tr(defaultPrompt);
  preview(spoken);
  refresh();
}
let voice = false,
  busy = false,
  stream,
  context,
  recorder,
  display,
  opening,
  displayVersion = 0,
  version = 0;
const video = document.createElement("video");
video.muted = true;
const panel = document.querySelector("main");
function resizeBar() {
  const style = getComputedStyle(panel);
  const settings = $("settings");
  let height =
    panel.offsetHeight +
    parseFloat(style.marginTop) +
    parseFloat(style.marginBottom);
  if (!settings.hidden) {
    // Ask for the full page even when it is squeezed into the compact window.
    const limit = parseFloat(getComputedStyle(settings).maxHeight);
    height += Math.min(settings.scrollHeight, limit) - settings.offsetHeight;
  }
  sky.send("resize", height, !settings.hidden);
}
const barObserver = new ResizeObserver(resizeBar);
barObserver.observe(panel);
// Switching tabs can change the content height without resizing the panel.
for (const child of $("settings").children) barObserver.observe(child);

// The live state already has a dedicated line. Avoid opening an answer
// panel for a second copy of "Listening" on every quiet turn.
let listeningMessage = false;
function syncResponse() {
  const taskChoice = !$("taskChoice").hidden;
  $("response").hidden =
    !taskChoice &&
    (!$("approval").hidden ||
      !$("answer").textContent ||
      (listeningMessage && voice && !$("identity").hidden));
}
function refresh() {
  const text = !!input.value.trim();
  $("go").hidden = !!prefs?.wayland && !text;
  $("go").classList.toggle("text", text);
  $("go").classList.toggle("voice", voice);
  $("go").title = text
    ? tr("Run command")
    : voice
      ? tr("End voice")
      : tr("Start voice");
  $("go").setAttribute("aria-label", $("go").title);
  $("stop").hidden = !busy && !voice;
  $("state").textContent = voice
    ? prefs?.liveModels?.[prefs.provider] || prefs?.provider === "minicpm"
      ? tr("Sharing mic + screen")
      : wording?.listening || tr("Listening")
    : busy
      ? wording?.working || tr("Working")
      : "";
  $("identity").classList.toggle("listening", voice);
  syncResponse();
}
let whisperAttempt = 0;
function status(text, whisperHelp = false) {
  whisperAttempt++;
  $("whisperHelp").hidden = !whisperHelp;
  $("whisperCheck").disabled = false;
  const answer = $("answer");
  const { scrollTop, scrollHeight, clientHeight, textContent } = answer;
  const atBottom = scrollHeight - clientHeight - scrollTop <= 1;
  listeningMessage = text === "Listening…" || text === tr("Listening…");
  answer.textContent =
    wording && text === "Listening…"
      ? wording.listening + "…"
      : wording && text === "Done"
        ? wording.done
        : text;
  syncResponse();
  // Keep the reader's place only while the same reply is growing or finishing.
  answer.scrollTop =
    !atBottom && answer.textContent.startsWith(textContent)
      ? scrollTop
      : answer.scrollHeight;
}
function fail(e) {
  status(
    tr(e.message.replace(/^Error invoking remote method '[^']+': Error: /, "")),
  );
}
input.oninput = () => {
  refresh();
  if (!prefs?.wayland && input.value.length === 1 && $("settings").hidden)
    sky.send("warm");
};
$("dismiss").onclick = () => status("");
$("whisperGuide").onclick = async () => {
  const attempt = whisperAttempt;
  try {
    await sky.invoke("localGuide", "whisper");
  } catch (error) {
    if (attempt === whisperAttempt) fail(error);
  }
};
$("whisperCheck").onclick = async () => {
  status(tr("Checking local Whisper…"), true);
  $("whisperCheck").disabled = true;
  const attempt = whisperAttempt;
  try {
    const problem = await sky.invoke("checkWhisper");
    if (attempt !== whisperAttempt) return;
    if (problem) status(problem, true);
    else status(tr("Whisper ready. Press the microphone to start."));
  } catch (error) {
    if (attempt === whisperAttempt) fail(error);
  }
};
function release() {
  version++;
  releaseDisplay();
}
function releaseDisplay() {
  displayVersion++;
  if (recorder?.state === "recording") recorder.stop();
  display?.getTracks().forEach((t) => t.stop());
  display = null;
  video.srcObject = null;
  frameCanvas.width = 0;
  opening = null;
}
function reset() {
  release();
  context?.close();
  context = null;
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
  $("taskChoice").hidden = true;
  $("taskChoiceActions")
    .querySelectorAll("button")
    .forEach((choice) => (choice.disabled = false));
  syncResponse();
  voice = busy = false;
  $("approval").hidden = true;
  preview("");
  refresh();
}
async function startVoice(automatic) {
  const v = version;
  const session = await sky.invoke("voice", automatic);
  if (v !== version || !session) return;
  voice = true;
  refresh();
  const mic = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
  });
  if (v !== version) {
    mic.getTracks().forEach((t) => t.stop());
    return;
  }
  stream = mic;
  stream.getAudioTracks()[0].onended = () => {
    if (stream === mic) sky.send("stop");
  };
  context = new AudioContext({ sampleRate: session.rate || 24000 });
  await context.audioWorklet.addModule("audio.js");
  if (v !== version) return;
  const processor = new AudioWorkletNode(context, "pcm");
  processor.port.onmessage = (e) => {
    if (voice && v === version) sky.send("audio", e.data);
  };
  context
    .createMediaStreamSource(stream)
    .connect(processor)
    .connect(context.destination);
  await context.resume();
  if (v === version && session.capture) await capture();
}
$("command").onsubmit = async (e) => {
  e.preventDefault();
  if (!$("settings").hidden) return;
  if (input.value.trim()) {
    preview("");
    sky.send("command", input.value);
    input.value = "";
    refresh();
  } else if (prefs?.wayland) return;
  else if (voice) sky.send("stop");
  else await beginVoice();
};
// A second press while voice is still connecting would open another
// microphone that Stop never releases.
let starting;
async function beginVoice(automatic = false) {
  if (starting === version) return;
  const requested = (starting = version);
  try {
    if (!prefs?.onboarded) {
      await openSettings();
      return;
    }
    await startVoice(automatic);
  } catch (e) {
    // Stop can close the AudioContext while addModule is still loading.
    // A cancelled start must never shut down the next recording.
    if (requested !== version) return;
    sky.send("stop");
    setTimeout(() => fail(e), 60);
  } finally {
    if (starting === requested) starting = undefined;
  }
}
$("stop").onclick = () => sky.send("stop");
$("taskChoiceActions").onclick = (event) => {
  const button = event.target.closest("[data-task-choice]");
  if (!button) return;
  $("taskChoiceActions")
    .querySelectorAll("button")
    .forEach((choice) => (choice.disabled = true));
  sky.send("taskChoice", button.dataset.taskChoice);
};
document.onkeydown = (e) => {
  if (e.isComposing) return;
  if (e.key === "Escape") {
    if (!$("settings").hidden) $("back").click();
    else sky.send("hide");
  }
};
function capture() {
  if (opening) return opening;
  const v = displayVersion;
  opening = (async () => {
    const s = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: 24 },
      audio: false,
    });
    if (v !== displayVersion) {
      s.getTracks().forEach((t) => t.stop());
      throw Error("Cancelled");
    }
    display = s;
    s.getVideoTracks()[0].onended = () => {
      if (s === display) sky.send("stop");
    };
    video.srcObject = s;
    await video.play();
  })();
  return opening;
}
const frameCanvas = document.createElement("canvas");
async function media(kind, arg, fresh = false) {
  if (fresh) {
    // Bind every GNOME recording to a new verified source. Leave the voice
    // session and any newer recording alone on failure or cancellation.
    releaseDisplay();
    const current = displayVersion;
    try {
      return await media(kind, arg);
    } finally {
      if (current === displayVersion) releaseDisplay();
    }
  }
  await capture();
  if (kind === "record") {
    const parts = [];
    const blob = await new Promise((resolve, reject) => {
      recorder = new MediaRecorder(display, { mimeType: "video/webm" });
      const current = recorder;
      current.ondataavailable = (e) => parts.push(e.data);
      current.onerror = () => reject(Error("Recording failed"));
      current.onstop = () => resolve(new Blob(parts));
      current.start();
      setTimeout(() => {
        if (current.state === "recording") current.stop();
      }, arg * 1000);
    });
    return blob.arrayBuffer();
  }
  const { videoWidth: w, videoHeight: h } = video;
  const c = kind === "crop" ? document.createElement("canvas") : frameCanvas;
  const r = kind === "crop" ? arg : { x: 0, y: 0, w: 1000, h: 1000 };
  const scale = kind === "crop" ? 1 : Math.min(1, 1440 / Math.max(w, h));
  const width = Math.max(1, Math.round(((w * r.w) / 1000) * scale));
  const height = Math.max(1, Math.round(((h * r.h) / 1000) * scale));
  if (c.width !== width) c.width = width;
  if (c.height !== height) c.height = height;
  c.getContext("2d").drawImage(
    video,
    (w * r.x) / 1000,
    (h * r.y) / 1000,
    (w * r.w) / 1000,
    (h * r.h) / 1000,
    0,
    0,
    c.width,
    c.height,
  );
  return kind === "crop" ? c.toDataURL() : c.toDataURL("image/jpeg", 0.78);
}
sky.on("ui", async (name, data) => {
  if (name === "updateProgress") {
    $("checkUpdates").disabled = !!data;
    $("updateStatus").textContent = data || tr("Updates from GitHub");
    return;
  }
  switch (name) {
    case "setup":
      input.value = data;
      refresh();
      if ($("settings").hidden) $("gear").click();
      break;
    case "reconnect":
      if ($("settings").hidden) openSettings(null, true);
      break;
    case "model":
      displayModel(prefs.provider, data);
      break;
    case "focus":
      input.focus();
      break;
    case "review":
      $("approval").hidden = !data;
      syncResponse();
      break;
    case "status":
      status(data);
      break;
    case "taskChoice":
      $("taskChoiceTitle").textContent = tr(
        "A new task arrived while the current task is running. What should I do?",
      );
      $("taskChoiceRequest").textContent = data?.request || "";
      $("taskChoice").hidden = false;
      $("taskChoiceActions")
        .querySelectorAll("button")
        .forEach((choice) => (choice.disabled = false));
      syncResponse();
      resizeBar();
      break;
    case "taskChoiceResolved":
      $("taskChoice").hidden = true;
      syncResponse();
      resizeBar();
      break;
    case "whisperUnavailable":
      status(data, true);
      break;
    case "partial":
      preview(data);
      break;
    case "busy":
      if (data && !$("whisperHelp").hidden) status("");
      busy = data;
      refresh();
      break;
    case "reset":
      reset();
      break;
    case "release":
      release();
      break;
    case "cancel":
      if (recorder?.state === "recording") recorder.stop();
      break;
    case "media":
      try {
        sky.send(
          "result",
          data.id,
          await media(data.kind, data.arg, data.fresh),
        );
      } catch (e) {
        sky.send("result", data.id, null, e.message);
      }
  }
});
input.focus();
