"""Actual command screens and print page; only API boundary local, network blocked."""
from pathlib import Path
from playwright.sync_api import sync_playwright
import json
import subprocess

root = Path(__file__).resolve().parents[1]
js = (root / '.directory-control/submission-ui-fixture.js').read_text()
css = next((root / 'dist/public/assets').glob('index-*.css')).read_text()
reports = []
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path='/usr/bin/chromium', headless=True, args=['--no-sandbox'])
    for width in [390, 1280]:
        page = browser.new_page(viewport={'width': width, 'height': 1100})
        page.set_default_timeout(10000)
        page.route('**/*', lambda route: route.abort())
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.set_content('<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><body><div id="root"></div></body></html>')
        page.add_style_tag(content=css)
        page.add_script_tag(content=js)
        link = page.get_by_role('link', name='Imprimer la commande CMD-LOCAL', exact=True)
        link.wait_for()
        assert link.get_attribute('href') == '/impression/commande/90000000-0000-4000-8000-000000000098'
        assert link.get_attribute('target') == '_blank'
        page.evaluate('window.setSubmissionMode("commands")')
        link.wait_for()
        assert page.get_by_role('button', name='Modifier CMD-LOCAL', exact=True).count() == 1
        link.dispatch_event('click', {'button': 0, 'ctrlKey': True})
        assert page.get_by_role('dialog').count() == 0
        page.evaluate('window.setSubmissionRole("lecture")')
        link.wait_for()
        assert page.get_by_role('button', name='Consulter CMD-LOCAL', exact=True).count() == 1
        page.evaluate('window.setSubmissionMode("print")')
        page.locator('.client-print-sheet').get_by_text('COMMANDE CLIENT', exact=True).wait_for()
        text = page.locator('.client-print-sheet').inner_text()
        assert 'À confirmer' in text and 'DEV-LOCAL' in text
        assert '100' in text and 'GNF' in text
        for absent in ['TVA', 'Total TTC', 'Prix unitaire', 'Document validé', 'buyPrice', 'commission']:
            assert absent not in text, absent
        page.evaluate('''() => {
            window.printCalls = 0;
            window.print = () => {
                window.printCalls++;
                window.printedText = document.querySelector('.client-print-sheet').innerText;
            };
            const command = window.localSubmissionRecords.find(r => r.kind === 'commande');
            command.data.subject = 'Commande actualisée avant impression';
            command.data.amountHT = 210000;
            command.version++;
        }''')
        page.get_by_role('button', name='Imprimer / enregistrer en PDF', exact=True).click()
        page.wait_for_function('window.printCalls === 1')
        assert page.evaluate('window.printRefetchCount') == 1
        assert 'Commande actualisée avant impression' in page.evaluate('window.printedText')
        assert '210' in page.evaluate('window.printedText')
        page.evaluate('window.failPrintVerification = true')
        page.get_by_role('button', name='Imprimer / enregistrer en PDF', exact=True).click()
        page.get_by_text('Commande indisponible lors de la vérification locale.', exact=True).wait_for()
        assert page.evaluate('window.printCalls') == 1
        page.evaluate('''window.failPrintVerification = false;
          const command = window.localSubmissionRecords.find(r => r.kind === 'commande');
          command.data.commandLines = JSON.stringify([
            {description:'Gants de protection', quantity:2, unit:'paire', unitPrice:1500},
            {description:'Casques de chantier', quantity:4, unit:'pièce', unitPrice:2000}
          ]); command.data.amountHT = 11000; command.version++;
          window.localSubmissionRecords.find(r=>r.kind==='chiffrage').data.subject='DEVISE MODIFIE NON REPRIS';
          window.setSubmissionMode('commands');''')
        link.wait_for()
        page.evaluate('window.setSubmissionMode("print")')
        page.locator('.client-print-sheet').get_by_text('Gants de protection', exact=True).wait_for()
        text = page.locator('.client-print-sheet').inner_text()
        assert 'Casques de chantier' in text and 'paire' in text and 'pièce' in text
        assert 'Prix unitaire' in page.locator('.client-print-lines').text_content()
        assert '1' in text and '500' in text and '11' in text
        assert 'DEVISE MODIFIE NON REPRIS' not in text
        for absent in ['TVA', 'Total TTC', 'buyPrice', 'commission']:
            assert absent not in text, absent
        assert not errors, errors
        assert not page.evaluate('document.documentElement.scrollWidth > innerWidth')
        page.screenshot(path=str(root / f'.print-control/commande-{width}.png'), full_page=True)
        reports.append({'width': width, 'detail_and_journal_links': True, 'edit_retained': True, 'read_only_print': True, 'fresh_version_before_print': True, 'failed_verification_blocks_print': True, 'all_stored_articles_quantities_and_prices': True, 'quote_changes_not_used': True, 'no_runtime_errors_or_overflow': True})
        page.close()
    page = browser.new_page(viewport={'width': 1280, 'height': 1100})
    page.route('**/*', lambda route: route.abort())
    page.set_content((root / '.print-control/commande.html').read_text())
    page.emulate_media(media='print')
    assert page.locator('.client-print-toolbar').is_hidden()
    pdf = root / '.print-control/commande.pdf'
    page.pdf(path=str(pdf), prefer_css_page_size=True, print_background=True)
    text = subprocess.check_output(['pdftotext', '-raw', str(pdf), '-'], text=True)
    for expected in ['COMMANDE CLIENT', 'CONTROLE-commande', 'À confirmer', 'DEV-SOURCE-CONTROLE', 'Total commande HT', 'Pour AKW']:
        assert ''.join(expected.split()) in ''.join(text.split()), expected
    for absent in ['TOOLBAR-NE-DOIT-PAS-IMPRIMER', 'TVA', 'Total TTC', 'Prix unitaire', 'Document validé']:
        assert absent not in text, absent
    info = subprocess.check_output(['pdfinfo', str(pdf)], text=True)
    assert '(A4)' in info, info
    page.screenshot(path=str(root / '.print-control/commande-a4.png'), full_page=True)
    page.set_content((root / '.print-control/commande-articles.html').read_text())
    pdf_articles = root / '.print-control/commande-articles.pdf'
    page.pdf(path=str(pdf_articles), prefer_css_page_size=True, print_background=True)
    detail_text = subprocess.check_output(['pdftotext', '-raw', str(pdf_articles), '-'], text=True)
    for expected in ['CONTROLE-ARTICLES', 'Gants de protection', 'Casques de chantier', 'Prix unitaire HT', 'paire', 'pièce', '11 000']:
        assert ''.join(expected.split()).casefold() in ''.join(detail_text.split()).casefold(), expected
    assert 'TVA' not in detail_text and 'Total TTC' not in detail_text
    page.screenshot(path=str(root / '.print-control/commande-articles-a4.png'), full_page=True)
    browser.close()
print(json.dumps({'interactions': reports, 'a4_pdf': True, 'a4_pdf_with_articles_quantities_and_prices': True, 'toolbar_hidden': True, 'no_invented_vat_or_approval': True}, ensure_ascii=False))
