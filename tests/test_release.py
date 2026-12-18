def test_calculator(app_page):
    p, _ = app_page
    p.click('a[href="#about"]')
    eq = p.locator('#equation')
    assert 'RM230' in eq.inner_text()
    p.check('#subsidy')
    assert 'RM280' in eq.inner_text()
    p.uncheck('#subsidy')
    p.fill('#pool','0')
    assert 'RM90' in eq.inner_text()
    p.fill('#donors','0')
    assert 'Operating shortfall' in eq.inner_text()

def test_review_warning(app_page):
    p, _ = app_page
    p.click('a[href="#rescue"]')
    p.fill('[name=Description]', '小狗')
    p.click('#profile button')
    assert 'Review this estimate manually' in p.inner_text('#result')
    p.fill('[name=Description]', 'Maple needs a quiet home.')
    assert 'changed' in p.inner_text('#result')
    p.click('#profile button')
    assert p.locator('#draft').is_visible()
    assert 'manually' not in p.inner_text('#result')

def test_reset_restores_initial_sponsor_choice(app_page):
    p, _ = app_page
    p.click('a[href="#fund"]')
    p.click('#obj-promotions')
    p.fill('#budget', '30')
    p.click('#reset')
    p.wait_for_function("fundObjective === 'pet' && fundBudget === 60",timeout=2500)
    assert p.locator('#budget').input_value() == '60'
    assert p.locator('#obj-pet').get_attribute('aria-pressed') == 'true'
