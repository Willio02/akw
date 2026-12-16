"""Exercise the actual React components locally; no database or SMTP calls."""
from pathlib import Path
import json
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]
js = (root / '.quote-control' / 'quote-articles-fixture.js').read_text()
css = next((root / 'dist' / 'public' / 'assets').glob('index-*.css')).read_text()
reports = []
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path='/usr/bin/chromium', headless=True, args=['--no-sandbox'])
    for width in [390, 1280]:
        page = browser.new_page(viewport={'width': width, 'height': 900})
        page.route('**/*', lambda route: route.abort())
        page.set_content('<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><body><div id="root"></div></body></html>')
        page.add_style_tag(content=css)
        page.add_script_tag(content=js)
        page.locator('#quote-article-1-subject').wait_for()
        page.locator('#quote-article-1-subject').fill('Gants de protection')
        page.locator('#quote-article-1-quantity').fill('2,5')
        page.locator('#quote-article-1-sell-price').fill('1200')
        page.get_by_role('button', name='Ajouter un article', exact=True).click()
        page.locator('#quote-article-2-subject').fill('Casques de sécurité')
        page.locator('#quote-article-2-quantity').fill('3')
        page.locator('#quote-article-2-sell-price').fill('4500')
        page.get_by_role('button', name='Ajouter un article', exact=True).click()
        page.locator('#quote-article-3-subject').fill('Chaussures de sécurité')
        page.locator('#quote-article-3-quantity').fill('2')
        page.locator('#quote-article-3-sell-price').fill('7500')
        page.get_by_role('button', name='Enregistrer les articles', exact=True).click()
        page.wait_for_function('window.capturedQuoteLines?.length === 3')
        lines = page.evaluate('window.capturedQuoteLines')
        assert lines[0]['quantity'] == 2.5
        assert [x['subject'] for x in lines] == ['Gants de protection', 'Casques de sécurité', 'Chaussures de sécurité']
        assert page.locator('#quote-article-3-subject').input_value() == 'Chaussures de sécurité'
        assert page.get_by_text('Échec de contrôle simulé : saisie conservée.', exact=True).is_visible()
        assert page.locator('.quote-articles-row[role=row]').count() == 6
        tableau = page.locator('.quote-articles-table').inner_text()
        assert '987654' not in tableau and '123456' not in tableau
        assert 'Article déjà enregistré A' in tableau and 'Gants de protection' in tableau
        total = round(2 * 1500 + 3 * 2000 + sum(x['quantity'] * x['sellPrice'] for x in lines))
        totals = page.locator('.quote-articles-totals').inner_text().replace('\u202f', '').replace('\u00a0', '').replace(' ', '')
        assert str(total) in totals
        page.get_by_role('button', name='Retirer l’article 2', exact=True).click()
        assert page.locator('.quote-articles-card').count() == 2
        assert page.locator('#quote-article-2-subject').input_value() == 'Chaussures de sécurité'
        page.locator('#quote-article-1-quantity').fill('0')
        page.get_by_role('button', name='Enregistrer les articles', exact=True).click()
        assert page.locator('#quote-article-1-error').is_visible()
        page.locator('#quote-article-1-quantity').fill('2,5')
        page.evaluate('window.setQuotePending(true)')
        page.wait_for_function('Array.from(document.querySelectorAll(".quote-articles-form input")).every(x => x.matches(":disabled"))')
        assert page.get_by_role('button', name='Annuler', exact=True).is_disabled()
        assert page.get_by_role('button', name='Ajouter un article', exact=True).is_disabled()
        assert page.get_by_role('button', name='Enregistrement…', exact=True).is_disabled()
        page.locator('.quote-articles-form').evaluate('(form) => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))')
        assert page.evaluate('window.capturedQuoteLines.length') == 3
        overflow = page.evaluate('document.documentElement.scrollWidth > window.innerWidth')
        assert not overflow, f'Horizontal page overflow at {width}px'
        reports.append({'width': width, 'submitted_articles': len(lines), 'locale_quantity': True, 'retained_after_error': True, 'removed_middle_row': True, 'invalid_quantity_blocked': True, 'pending_disabled': True, 'no_page_overflow': True})
        page.close()
    browser.close()
print(json.dumps(reports, ensure_ascii=False))
