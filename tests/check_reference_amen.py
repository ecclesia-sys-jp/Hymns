"""Reference-only Amen publishing guard regression."""
import sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'scripts'))
from make_midi_index import filter_orphan_amens
key='midi/1954/448_a.mid'; main='midi/21/536.mid'
h='a'*64; a='b'*64; mismatch='c'*64
def check(*,pin=h,source_hash=h,related=True,src_status='pd',status='pending',mode=None,own=False,expect=True):
    hymn={'num':'448','status':status,'reuse21':'536','related21':['536'] if related else [],'reuse21Hash':h}
    source={'num':'536','status':src_status}
    if mode: source['playbackMode']=mode
    found={key:a}
    if source_hash: found[main]=source_hash
    if own: found[key.replace('_a.mid','.mid')]=mismatch
    rejected=[]; approvals={key:{'reference_main_sha256':pin}}
    filter_orphan_amens(found,rejected,{key:hymn},{'21':[source]},approvals)
    assert (key in found)==expect,(found,rejected)
    assert (key in rejected)!=expect
check()
check(pin=None,expect=False)
check(pin=mismatch,expect=False)
check(source_hash=None,expect=False)
check(source_hash=mismatch,expect=False)
check(related=False,expect=False)
check(src_status='copyrighted',expect=False)
check(status='copyrighted',expect=False)
check(mode='opening_closing_refrain',expect=False)
check(own=True,pin=None)
print('PASS reference Amen index guard')
