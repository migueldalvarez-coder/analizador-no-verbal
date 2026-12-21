# Transcribe la voz con Whisper (faster-whisper, CPU) si YouTube no dio subtítulos.
# Escribe líneas "[m:ss] texto" en work/transcripcion.txt
import sys, os, glob
work = sys.argv[1]
if glob.glob(os.path.join(work, '*.vtt')):
    print('hay subtítulos de YouTube; no hace falta transcribir'); sys.exit(0)
from faster_whisper import WhisperModel
model = WhisperModel('base', device='cpu', compute_type='int8')
segs, info = model.transcribe(os.path.join(work, 'v.mp4'), vad_filter=False, beam_size=1, condition_on_previous_text=False)
with open(os.path.join(work, 'transcripcion.txt'), 'w') as f:
    for s in segs:
        t = int(s.start)
        f.write(f'[{t // 60}:{t % 60:02d}] {s.text.strip()}\n')
print('idioma:', info.language)
