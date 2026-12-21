# Extrae, a ~10 fotogramas por segundo, los puntos de la cara (478 con iris) y del cuerpo (33)
# con MediaPipe Holistic. Escribe una línea JSON por fotograma.
import sys, json, cv2, mediapipe as mp

src, dst = sys.argv[1], sys.argv[2]
cap = cv2.VideoCapture(src)
fps = cap.get(cv2.CAP_PROP_FPS) or 30
w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH)); h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
step = max(1, round(fps / 10))
r4 = lambda v: round(float(v), 4)
with mp.solutions.holistic.Holistic(static_image_mode=False, model_complexity=1, refine_face_landmarks=True,
                                    min_detection_confidence=0.5, min_tracking_confidence=0.5) as hol, open(dst, 'w') as out:
    out.write(json.dumps({'w': w, 'h': h, 'fps': fps}) + '\n')
    i = 0
    while True:
        ok, frame = cap.read()
        if not ok: break
        if i % step == 0:
            res = hol.process(cv2.cvtColor(frame, cv2.COLOR_BGR2RGB))
            rec = {'t': round(i / fps, 3)}
            if res.face_landmarks:
                rec['f'] = [c for p in res.face_landmarks.landmark for c in (r4(p.x), r4(p.y))]
            if res.pose_landmarks:
                rec['p'] = [c for p in res.pose_landmarks.landmark for c in (r4(p.x), r4(p.y), r4(p.visibility))]
            out.write(json.dumps(rec, separators=(',', ':')) + '\n')
        i += 1
print('fotogramas procesados:', i // step)
