"""Real-component UI checks with an isolated transport; no database or network."""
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
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.set_content('<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><body><div id="root"></div></body></html>')
        page.add_style_tag(content=css)
        page.add_script_tag(content=js)

        def mode(name):
            page.evaluate('(name) => window.setSubmissionMode(name)', name)

        def cancel(label, reference, reason):
            page.get_by_role('button', name=label, exact=True).click()
            dialog = page.get_by_role('dialog')
            dialog.get_by_label('Raison de l’annulation', exact=False).fill(reason)
            dialog.get_by_label('Recopiez la référence', exact=False).fill(reference)
            dialog.get_by_role('button', name='Confirmer l’annulation', exact=True).click()
            dialog.wait_for(state='hidden')

        def consult(reference):
            page.get_by_role('button', name=f'Consulter {reference}', exact=True).click()
            page.get_by_role('dialog').wait_for()
            assert page.get_by_role('button', name='Enregistrer la version', exact=True).count() == 0

        def close():
            page.get_by_role('button', name='Fermer', exact=True).last.click()

        page.get_by_role('button', name='Annuler le devis DEV-LOCAL', exact=True).wait_for()
        page.evaluate('window.setSubmissionRole("operations")')
        page.get_by_role('button', name='Modifier le devis', exact=True).wait_for()
        assert page.get_by_role('button', name='Annuler le devis DEV-LOCAL', exact=True).count() == 0
        assert page.get_by_role('button', name='Annuler l’affaire AFF-LOCAL', exact=True).count() == 0
        page.evaluate('window.setSubmissionRole("principal"); window.setSubmissionMode("commands")')
        page.get_by_role('button', name='Annuler la commande CMD-LOCAL', exact=True).click()
        dialog = page.get_by_role('dialog')
        confirm = dialog.get_by_role('button', name='Confirmer l’annulation', exact=True)
        assert confirm.is_disabled()
        reason = dialog.get_by_label('Raison de l’annulation', exact=False)
        reference = dialog.get_by_label('Recopiez la référence', exact=False)
        reason.fill('Commande saisie deux fois')
        reference.fill('MAUVAISE-REFERENCE')
        assert confirm.is_disabled()
        reference.fill('CMD-LOCAL')
        assert confirm.is_enabled()
        page.evaluate('window.failCancellation = true')
        confirm.click()
        dialog.get_by_text('Annulation refusée de contrôle : motif conservé.', exact=True).wait_for()
        assert reason.input_value() == 'Commande saisie deux fois'
        assert reference.input_value() == 'CMD-LOCAL'
        page.evaluate('window.pauseCancellation = true')
        confirm.click()
        page.get_by_role('button', name='Annulation…', exact=True).wait_for()
        assert reason.is_disabled()
        page.evaluate('window.pauseCancellation = false; window.releaseCancellation()')
        page.wait_for_function('window.lastCancellation?.reason === "Commande saisie deux fois"')
        dialog.wait_for(state='hidden')
        assert page.get_by_role('button', name='Modifier CMD-LOCAL', exact=True).count() == 0
        mode('cancellations')
        page.get_by_text('Commande saisie deux fois', exact=False).wait_for()
        consult('CMD-LOCAL')
        assert page.locator('#record-reference').input_value() == 'CMD-LOCAL'
        assert page.locator('#record-reference').evaluate('(e) => e.readOnly')
        close()

        page.evaluate('window.resetSubmission(18); window.blockCancellation = true')
        mode('commands')
        page.get_by_role('button', name='Annuler la commande CMD-LOCAL', exact=True).click()
        dialog = page.get_by_role('dialog')
        dialog.get_by_text('Une facture active est liée : annulation impossible.', exact=True).wait_for()
        dialog.get_by_label('Raison de l’annulation', exact=False).fill('Commande incorrecte')
        dialog.get_by_label('Recopiez la référence', exact=False).fill('CMD-LOCAL')
        assert dialog.get_by_role('button', name='Confirmer l’annulation', exact=True).is_disabled()
        dialog.get_by_role('button', name='Conserver la pièce', exact=True).click()
        page.evaluate('window.resetSubmission(18)')
        mode('detail')
        cancel('Annuler le devis DEV-LOCAL', 'DEV-LOCAL', 'Client a retiré sa demande')
        assert page.get_by_role('button', name='Soumettre', exact=True).count() == 0
        assert page.get_by_role('button', name='Ajouter des articles au devis', exact=True).count() == 0
        assert page.get_by_text('DEV-LOCAL', exact=False).count() == 0
        assert page.get_by_text('Gants', exact=True).count() == 0
        assert page.get_by_text('Client a retiré sa demande', exact=False).count() == 0
        assert page.evaluate('window.localSubmissionRecords.find(r => r.kind === "commande").archived') is False
        mode('cancellations')
        consult('DEV-LOCAL')
        page.get_by_role('dialog').get_by_text('Gants', exact=True).wait_for()
        assert page.get_by_role('button', name='Ajouter des articles au devis', exact=True).count() == 0
        close()
        mode('commands')
        cancel('Annuler la commande CMD-LOCAL', 'CMD-LOCAL', 'Commande abandonnée')
        mode('detail')
        cancel('Annuler l’affaire AFF-LOCAL', 'AFF-LOCAL', 'Dossier sans suite')
        assert page.get_by_text('Gants', exact=True).count() == 0
        assert page.get_by_role('button', name='Consulter', exact=True).count() == 0
        mode('affairs')
        assert page.locator('a.affair-table-row').count() == 0
        mode('cancellations')
        for ref in ['AFF-LOCAL', 'DEV-LOCAL', 'CMD-LOCAL']:
            page.get_by_role('button', name=f'Consulter {ref}', exact=True).wait_for()
        search = page.get_by_label('Rechercher dans les annulations', exact=True)
        search.fill('Commande abandonnée')
        assert page.get_by_role('button', name='Consulter CMD-LOCAL', exact=True).count() == 1
        assert page.get_by_role('button', name='Consulter AFF-LOCAL', exact=True).count() == 0
        search.fill('Aucun résultat possible')
        assert page.get_by_role('button', name='Consulter CMD-LOCAL', exact=True).count() == 0
        search.fill('')
        page.get_by_label('Type d’annulation', exact=True).select_option('affaire')
        consult('AFF-LOCAL')
        assert page.locator('#record-reference').input_value() == 'AFF-LOCAL'
        page.get_by_role('dialog').get_by_text('Gants', exact=True).wait_for()
        close()
        page.get_by_label('Type d’annulation', exact=True).select_option('all')
        assert page.get_by_role('button', name='Consulter DEV-LOCAL', exact=True).count() == 1
        page.evaluate('window.setSubmissionRole("lecture")')
        page.get_by_role('button', name='Consulter CMD-LOCAL', exact=True).wait_for()
        assert page.get_by_role('button', name='Annuler la commande CMD-LOCAL', exact=True).count() == 0
        assert not errors, errors
        assert not page.evaluate('document.documentElement.scrollWidth > innerWidth')
        page.screenshot(path=str(root / f'.directory-control/annulations-{width}.png'), full_page=True)
        page.evaluate('''window.localSubmissionRecords.push({
          ...window.localSubmissionRecords.find(r=>r.kind==='commande'),
          id:'90000000-0000-4000-8000-000000000090', reference:'CMD-LEGACY',
          data:{date:'2026-01-01',type:'Client',party:'Ancien client',subject:'Ancienne annulation',amountHT:100,status:'Annulée'}
        }); window.setSubmissionMode('affairs');''')
        mode('cancellations')
        row = page.get_by_role('row').filter(has_text='CMD-LEGACY')
        assert row.get_by_text('Non renseigné', exact=True).count() == 3
        consult('CMD-LEGACY')
        assert page.locator('#record-reference').input_value() == 'CMD-LEGACY'
        close()
        page.evaluate('window.setSubmissionRole("principal"); window.resetSubmission(18)')
        for form_mode, prefix in [('commands', 'CMD'), ('frais', 'FRA'), ('paiement', 'PAI'), ('commission', 'COM')]:
            mode(form_mode)
            page.get_by_role('button', name='Nouveau', exact=True).click()
            assert page.locator('#record-reference').evaluate('(e) => e.readOnly && !e.required && e.value === ""')
            page.get_by_text(f'{prefix}-AKW-', exact=False).wait_for()
            page.get_by_role('button', name='Annuler', exact=True).click()
        assert not errors, errors
        assert not page.evaluate('document.documentElement.scrollWidth > innerWidth')
        reports.append({'width': width, 'principal_only': True, 'reason_and_exact_reference': True, 'blocked_links': True, 'error_retains_input': True, 'pending_blocks': True, 'registry_read_only_and_search_and_type': True, 'cancelled_removed_from_active': True, 'quote_keeps_command_and_articles': True, 'automatic_reference_fields_CMD_FRA_PAI_COM': True, 'no_error_or_overflow': True})
        page.close()
    browser.close()
print(json.dumps(reports, ensure_ascii=False))
