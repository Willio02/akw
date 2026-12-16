"""Local UI interactions: actual pages and forms, no production account/data/network."""
from pathlib import Path
from playwright.sync_api import sync_playwright
import json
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
        errors = []; page.on('pageerror', lambda e: errors.append(str(e)))
        page.set_content('<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><body><div id="root"></div></body></html>')
        page.add_style_tag(content=css); page.add_script_tag(content=js)
        vat = page.get_by_label('TVA du devis', exact=False)
        vat.wait_for(); assert vat.input_value() == ''
        assert page.get_by_role('button', name='Soumettre', exact=True).is_disabled()
        page.get_by_role('button', name='Modifier le devis', exact=True).click()
        page.locator('#field-quoteVatRate').wait_for()
        assert page.locator('#field-quoteVatRate').input_value() == ''
        page.get_by_role('button', name='Annuler', exact=True).click()
        for rate in [18, 0]:
            page.evaluate('window.resetSubmission(null)')
            vat.wait_for(); vat.select_option(str(rate))
            assert page.get_by_role('button', name='Soumettre', exact=True).is_enabled()
            page.evaluate('window.pauseSubmission = true')
            page.get_by_role('button', name='Soumettre', exact=True).click()
            page.wait_for_function('(rate) => window.lastSubmission?.quoteVatRate === rate', arg=rate)
            assert vat.is_disabled()
            assert page.get_by_role('button', name='Envoi…', exact=True).is_disabled()
            page.evaluate('window.pauseSubmission = false; window.releaseSubmission()')
            page.wait_for_function('window.localSubmissionRecords[0].data._reviewState === "pending"')
            assert page.get_by_text('À valider', exact=True).count() >= 1
        page.evaluate('window.resetSubmission(5)')
        vat.wait_for(); assert vat.input_value() == '5'
        page.get_by_role('button', name='Soumettre', exact=True).click()
        page.wait_for_function('window.lastSubmission && !("quoteVatRate" in window.lastSubmission)')
        dialogs = []
        def confirm_dialog(dialog):
            dialogs.append(dialog.message)
            dialog.accept()
        page.on('dialog', confirm_dialog)
        page.get_by_role('button', name='Confirmer', exact=True).click()
        page.wait_for_function('window.lastDecision?.decision === "approved"')
        page.get_by_text('Commande client rattachée : CMD-LOCAL', exact=True).wait_for()
        assert any('commande client' in message for message in dialogs)
        assert 'affaire=90000000-0000-4000-8000-000000000099' in page.get_by_role('link', name='Voir la commande rattachée', exact=True).get_attribute('href')
        page.evaluate('window.resetSubmission(null)')
        vat.wait_for(); vat.select_option('18'); page.evaluate('window.failSubmission = true')
        page.get_by_role('button', name='Soumettre', exact=True).click()
        page.get_by_text('Soumission refusée de contrôle : choix conservé.', exact=True).wait_for()
        assert vat.input_value() == '18'
        page.evaluate('window.setSubmissionMode("commands")')
        page.get_by_role('button', name='Modifier CMD-LOCAL', exact=True).click()
        page.get_by_label('Objet / lot', exact=False).fill('Commande corrigée avant envoi')
        page.get_by_role('button', name='Enregistrer la version', exact=True).click()
        page.wait_for_function('window.lastCommandSave?.data.subject === "Commande corrigée avant envoi"')
        assert page.evaluate('window.lastCommandSave.version') == 1
        page.get_by_role('button', name='Modifier CMD-LOCAL', exact=True).click()
        assert page.get_by_label('Objet / lot', exact=False).input_value() == 'Commande corrigée avant envoi'
        page.get_by_role('button', name='Annuler', exact=True).click()
        page.evaluate('window.setSubmissionRole("lecture")')
        page.get_by_role('button', name='Consulter CMD-LOCAL', exact=True).wait_for()
        assert page.get_by_role('button', name='Modifier CMD-LOCAL', exact=True).count() == 0
        page.get_by_role('button', name='Consulter CMD-LOCAL', exact=True).click()
        assert page.get_by_role('button', name='Enregistrer la version', exact=True).count() == 0
        assert not errors, errors
        assert not page.evaluate('document.documentElement.scrollWidth > innerWidth')
        reports.append({'width': width, 'quote_edit_visible': True, 'explicit_vat_before_submission': True, '18_and_0_forwarded_numerically': True, 'pending_blocked': True, 'legacy_rate_preserved': True, 'command_after_confirmation_linked': True, 'choice_retained_on_error': True, 'command_edit_saved': True, 'read_only': True, 'no_runtime_error_or_overflow': True})
        page.close()
    browser.close()
print(json.dumps(reports, ensure_ascii=False))
