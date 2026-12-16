"""Extended cancellation UI checks: real React components, isolated transport only."""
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

        def reset(linked=False):
            page.evaluate('(linked) => {window.resetSubmission(18); window.seedCancellationDocuments(linked);}', linked)

        def fill(dialog, reference, reason):
            dialog.get_by_label('Raison de l’annulation', exact=False).fill(reason)
            dialog.get_by_label('Recopiez la référence', exact=False).fill(reference)

        def consult(reference):
            page.get_by_role('button', name=f'Consulter {reference}', exact=True).click()
            dialog = page.get_by_role('dialog')
            assert dialog.locator('#record-reference').input_value() == reference
            assert dialog.locator('#record-reference').evaluate('(e) => e.readOnly')
            assert dialog.get_by_role('button', name='Enregistrer la version', exact=True).count() == 0
            assert dialog.get_by_role('button', name='Soumettre', exact=True).count() == 0
            assert dialog.get_by_role('button', name='Confirmer l’annulation', exact=True).count() == 0
            return dialog

        def close():
            page.get_by_role('button', name='Fermer', exact=True).last.click()

        reset(True)
        mode('commands')
        label = 'Annuler la commande CMD-LOCAL'
        page.get_by_role('button', name=label, exact=True).click()
        dialog = page.get_by_role('dialog')
        box = dialog.get_by_role('checkbox', name='Annuler également les pièces liées', exact=True)
        assert not box.is_checked()
        for reference in ['FAC-CONTROLE-CLIENT', 'FAC-CONTROLE-FOURNISSEUR', 'BDL-CONTROLE', 'PAI-CONTROLE']:
            dialog.get_by_text(reference, exact=False).wait_for()
        fill(dialog, 'CMD-LOCAL', 'Commande et pièces liées saisies par erreur')
        assert dialog.get_by_role('button', name='Confirmer l’annulation', exact=True).is_disabled()
        dialog.get_by_role('button', name='Conserver la pièce', exact=True).click()
        assert page.evaluate('window.localSubmissionRecords.every(r => !r.archived)')
        assert page.evaluate('window.lastCancellation === undefined')

        page.get_by_role('button', name=label, exact=True).click()
        dialog = page.get_by_role('dialog')
        box = dialog.get_by_role('checkbox', name='Annuler également les pièces liées', exact=True)
        box.check()
        fill(dialog, 'CMD-LOCAL', 'Commande et pièces liées saisies par erreur')
        confirm = dialog.get_by_role('button', name='Confirmer l’annulation', exact=True)
        assert confirm.is_enabled()
        page.evaluate('window.failCancellation = true')
        confirm.click()
        dialog.get_by_text('Annulation refusée de contrôle : motif conservé.', exact=True).wait_for()
        assert box.is_checked()
        assert dialog.get_by_label('Raison de l’annulation', exact=False).input_value() == 'Commande et pièces liées saisies par erreur'
        dialog.get_by_role('button', name='Revérifier les liens', exact=True).click()
        page.evaluate('window.pauseCancellation = true')
        confirm.click()
        page.get_by_role('button', name='Annulation…', exact=True).wait_for()
        assert box.is_disabled()
        assert dialog.get_by_label('Raison de l’annulation', exact=False).is_disabled()
        page.evaluate('window.pauseCancellation = false; window.releaseCancellation()')
        dialog.wait_for(state='hidden')
        payload = page.evaluate('window.lastCancellation')
        assert payload['includeLinked'] is True
        assert len(payload['linkedVersions']) == 4
        expected = {'FAC-CONTROLE-CLIENT', 'FAC-CONTROLE-FOURNISSEUR', 'BDL-CONTROLE', 'PAI-CONTROLE'}
        cancelled = page.evaluate('window.localSubmissionRecords.filter(r => r.archived).map(r => r.reference)')
        assert set(cancelled) == expected | {'CMD-LOCAL'}
        assert page.evaluate('window.localSubmissionRecords.filter(r => ["affaire","chiffrage","frais","commission"].includes(r.kind)).every(r => !r.archived)')
        assert not page.evaluate('document.documentElement.scrollWidth > innerWidth')

        mode('cancellations')
        for reference in sorted(expected | {'CMD-LOCAL'}):
            dialog = consult(reference)
            if reference in ['FAC-CONTROLE-CLIENT', 'BDL-CONTROLE']:
                assert 'CMD-LOCAL' in dialog.locator('#field-commandId option:checked').inner_text()
            if reference == 'PAI-CONTROLE':
                assert 'FAC-CONTROLE-CLIENT' in dialog.locator('#field-documentId option:checked').inner_text()
                assert dialog.locator('#field-transaction').input_value() == 'TRANSACTION-CONSERVEE'
                assert dialog.locator('#field-amount').input_value() == '50'
            close()

        cases = [
            ('paiement', 'le paiement', 'PAI-CONTROLE'),
            ('factureClient', 'la facture client', 'FAC-CONTROLE-CLIENT'),
            ('factureFournisseur', 'la facture fournisseur', 'FAC-CONTROLE-FOURNISSEUR'),
            ('livraison', 'la livraison', 'BDL-CONTROLE'),
            ('frais', 'les frais', 'FRA-CONTROLE'),
            ('commission', 'la commission', 'COM-CONTROLE'),
        ]
        reset(False)
        for journal, article, reference in cases:
            mode(journal)
            page.get_by_role('button', name=f'Annuler {article} {reference}', exact=True).click()
            dialog = page.get_by_role('dialog')
            fill(dialog, reference, f'Annulation documentée de {reference}')
            dialog.get_by_role('button', name='Confirmer l’annulation', exact=True).click()
            dialog.wait_for(state='hidden')
            assert page.get_by_role('button', name=f'Annuler {article} {reference}', exact=True).count() == 0
            mode('cancellations')
            page.get_by_label('Type d’annulation', exact=True).select_option(journal)
            consult(reference)
            close()
            page.get_by_label('Type d’annulation', exact=True).select_option('all')
        assert page.evaluate('window.localSubmissionRecords.find(r => r.kind === "commande").archived') is False
        assert not page.evaluate('document.documentElement.scrollWidth > innerWidth')
        page.screenshot(path=str(root / f'.directory-control/annulations-completes-{width}.png'), full_page=True)

        reset(False)
        page.evaluate('window.setSubmissionRole("lecture")')
        for journal, article, reference in cases:
            mode(journal)
            assert page.get_by_role('button', name=f'Annuler {article} {reference}', exact=True).count() == 0
        page.evaluate('window.setSubmissionRole("principal")')
        mode('detail')
        for journal, article, reference in cases:
            page.get_by_role('button', name=f'Annuler {article} {reference}', exact=True).wait_for()
        assert not errors, errors
        assert not page.evaluate('document.documentElement.scrollWidth > innerWidth')
        reports.append({'width': width, 'all_requested_document_actions': True, 'keep_without_mutation': True, 'linked_cancellation_explicit_and_versioned': True, 'error_reverification_and_pending': True, 'unrelated_documents_preserved': True, 'all_types_read_only_in_registry': True, 'historical_command_and_payment_references_preserved': True, 'principal_only': True, 'no_error_or_overflow': True})
        page.close()
    browser.close()
print(json.dumps(reports, ensure_ascii=False))
