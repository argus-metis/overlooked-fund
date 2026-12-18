from pathlib import Path
from playwright.sync_api import sync_playwright
import subprocess,base64,sys
root=Path('media_source')
with sync_playwright() as w:
 b=w.chromium.launch(executable_path=__import__('os').environ.get('CHROME_PATH'),args=['--no-sandbox'])
 p=b.new_page();p.goto((root/'animate.html').resolve().as_uri())
 for i,name in enumerate('brownie milo kopi luna teddy pepper'.split()):
  for j,item in enumerate(['treat','toy']):
   fn=Path(f'docs/overlooked_fund/clips/{name}-{item}.mp4')
   if '--preview' in sys.argv:
    for k,t in enumerate([.92,1.54 if j==0 else 2.11,4.18]):
     (root/f'pet{i}{j}{k}.jpg').write_bytes(base64.b64decode(p.evaluate(f'frame({i},{j},{t})')))
   else:
    a=subprocess.Popen(('ffmpeg -v error -y -f image2pipe -framerate 24 -vcodec mjpeg -i pipe:0 -vf format=yuv420p -vcodec libx264 -profile:v baseline -threads 4 -preset fast -crf 21 -movflags +faststart '+str(fn)).split(),stdin=subprocess.PIPE)
    for k in range(0,120,8):
     for x in p.evaluate(f'Array.from({{length:8}},(_,m)=>frame({i},{j},({k}+m)/24))'):a.stdin.write(base64.b64decode(x))
    a.stdin.close();assert a.wait()==0;print(fn,fn.stat().st_size,flush=True)
 b.close()

if '--preview' not in sys.argv:
 for f in Path('docs/overlooked_fund/clips').glob('*.mp4'):
  pos='2.12' if 'toy' in f.name else '4.25'
  subprocess.run(['ffmpeg','-v','error','-y','-ss',pos,'-i',str(f),'-frames:v','1','-q:v','73',str(f.with_suffix('.webp'))],check=True)
