import pytest

def send(p,i,k):
    p.evaluate(f"give({i})")
    p.click(f'[data-item="{k}"]')
    p.click('#gift-confirm')
    p.wait_for_selector('#rc-done',timeout=4000)

@pytest.mark.parametrize('i',range(6))
def test_individual_rewards(app_page,i):
    p,errors=app_page
    p.set_viewport_size({'width':390,'height':844})
    for k in ['toy','treat']:
        send(p,i,k)
        assert 'Prerecorded animation' in p.inner_text('.reward')
        if k=='treat':
            assert 'never trigger extra treats' in p.inner_text('.reward')
        p.wait_for_function("document.querySelector('video')?.currentTime > 0.05", timeout=4000)
        assert p.evaluate("document.querySelector('video').muted && document.querySelector('video').duration===5")
        assert p.evaluate("document.querySelector('video').src.endsWith('/'+clipKeys["+str(i)+"]+'-"+k+".mp4')")
        assert p.evaluate("document.querySelector('video').getBoundingClientRect().bottom < innerHeight")
        p.wait_for_function("document.querySelector('video').ended",timeout=8000)
        p.click('.clip-play')
        p.wait_for_function("!document.querySelector('video').paused",timeout=2500)
        p.click('#rc-done')
    send(p,i,'toy')
    assert p.locator('video').count()==0
    assert 'original clip is saved' in p.inner_text('#content')
    assert 'No new recording' in p.inner_text('#content')
    p.reload()
    p.wait_for_selector('.hero')
    p.click('#history')
    assert p.locator('video').count()==2
    p.locator('.clip-play').last.click()
    p.wait_for_function("document.querySelectorAll('video')[1].currentTime>0",timeout=4000)
    assert p.evaluate('state.gifts.length')==3
    p.keyboard.press('Escape')
    p.click('#reset')
    p.click('#history')
    assert p.locator('video').count()==0

def test_reduced_motion_and_non_rewards(app_page):
    p,_=app_page
    p.emulate_media(reduced_motion="reduce")
    for k in ('boost','bed','vet'):
        send(p,0,k)
        assert not p.locator('video').count()
        p.click('#rc-done')
    send(p,1,'toy')
    assert p.evaluate("document.querySelector('video').paused")
    p.click('.clip-play')
    p.wait_for_function("document.querySelector('video').currentTime>0",timeout=3000)

def test_shared_and_pass(app_page):
    p,_=app_page
    send(p,0,'vet')
    send(p,0,'toy')
    send(p,0,'toy')
    p.evaluate("give(0,'treat')")
    p.click('#mode-share')
    p.click('#gift-confirm')
    p.wait_for_selector('#rc-share')
    assert p.evaluate("state.gifts.at(-1).allocations.length")==2
    p.click('#rc-share')
    assert p.evaluate("state.gifts.at(-1).allocations.every(a=>document.querySelector('#share-text').value.includes(pets[a.i].Name))")
    p.keyboard.press('Escape')
    p.click('#history')
    assert p.locator('.reward[data-gift="treat"]').count()==2
    p.keyboard.press('Escape')
    p.click('#reset')
    p.click('#pass-start')
    p.wait_for_selector('.week-art')
    p.click('#pass-next')
    p.click('#pass-next')
    assert p.locator('.week-art').count()==2
    p.click('#pass-adopt')
    p.wait_for_selector('#cel-share')
    p.keyboard.press('Escape')
    p.click('#history')
    assert not p.locator('video').count()
    assert 'No gift recorded' in p.inner_text('#content')
    assert 'Share supporter card' not in p.inner_text('#content')
