// Frontend controller
let lastJobId = null;

const ruffle = window.RufflePlayer ? window.RufflePlayer.newest() : null;
document.getElementById('loadSwf').addEventListener('click', async () => {
  const url = document.getElementById('swfUrl').value.trim();
  if (!url) return alert('Paste a SWF URL from web.archive.org');
  const proxied = '/swf-proxy?url=' + encodeURIComponent(url);
  const cont = document.getElementById('swfContainer');
  cont.innerHTML = '';
  // Hide native video element when showing SWF
  const video = document.getElementById('video');
  video.style.display = 'none';
  if (!ruffle) {
    cont.innerText = 'Ruffle not loaded in this browser.';
    return;
  }
  const player = ruffle.createPlayer();
  // Use responsive sizing (container controls aspect ratio)
  player.style.width = '100%';
  player.style.height = '100%';
  cont.appendChild(player);
  try {
    await player.load(proxied);
    console.log('SWF loaded via proxy:', proxied);
  } catch (err) {
    console.error('Ruffle failed to load SWF:', err);
    cont.innerText = 'Ruffle failed to load SWF — may be unsupported (AS3/NetStream). Check console.';
    // restore video element visibility
    video.style.display = '';
  }
});

// RTMP->HLS proxy start
document.getElementById('startProxy').addEventListener('click', async () => {
  const url = document.getElementById('streamUrl').value.trim();
  if (!url) return alert('Paste an RTMP/FLV/MP4 URL');
  const resp = await fetch('/proxy/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url })
  });
  const j = await resp.json();
  if (j.error) return alert('Error: ' + j.error);
  lastJobId = j.id;
  playHls(j.playlist);
});

// Stop proxy
document.getElementById('stopProxy').addEventListener('click', async () => {
  if (!lastJobId) return alert('No job to stop.');
  await fetch('/proxy/stop', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: lastJobId }) });
  lastJobId = null;
  const video = document.getElementById('video');
  video.src = '';
});

function playHls(playlistUrl) {
  const video = document.getElementById('video');
  // ensure video is visible (hide SWF container)
  const cont = document.getElementById('swfContainer');
  cont.innerHTML = '';
  video.style.display = '';
  video.style.width = '100%';
  video.style.height = '100%';
  const absolute = playlistUrl;
  if (Hls.isSupported()) {
    const hls = new Hls();
    hls.loadSource(absolute);
    hls.attachMedia(video);
    hls.on(Hls.Events.MANIFEST_PARSED, function() { video.play(); });
  } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
    video.src = absolute;
    video.addEventListener('loadedmetadata', function() { video.play(); });
  } else {
    alert('No HLS support in this browser.');
  }
}

// Archive scan
async function scanArchive() {
  const url = document.getElementById('archiveUrl').value.trim();
  if (!url) return alert('Paste a web.archive.org page URL');
  const resp = await fetch(`/archive/fetch?url=${encodeURIComponent(url)}`);
  const j = await resp.json();
  if (j.error) return alert('Error: ' + j.error);
  const out = document.getElementById('scanResults');
  out.innerHTML = '';
  const list = document.createElement('ul');
  j.candidates.forEach(u => {
    const li = document.createElement('li');
    li.innerHTML = `${u} `;
    const inspectBtn = document.createElement('button');
    inspectBtn.textContent = 'Inspect SWF';
    inspectBtn.onclick = async () => {
      const r = await fetch(`/swf/inspect?url=${encodeURIComponent(u)}`);
      const info = await r.json();
      alert(JSON.stringify(info, null, 2));
    };
    const loadBtn = document.createElement('button');
    loadBtn.textContent = 'Load SWF (Ruffle)';
    loadBtn.onclick = () => {
      document.getElementById('swfUrl').value = u;
      document.getElementById('loadSwf').click();
    };
    li.appendChild(inspectBtn);
    li.appendChild(loadBtn);
    list.appendChild(li);
  });
  out.appendChild(list);
}

document.getElementById('scanArchive').addEventListener('click', scanArchive);
