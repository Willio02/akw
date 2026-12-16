import { trpc } from "@/lib/trpc";

export function ReviewNotificationSettings() {
  const configuration = trpc.notifications.configuration.useQuery();
  return (
    <section className="help-card">
      <h2>Notifications des documents soumis</h2>
      <p>
        Chaque nouvelle soumission d’un devis ou d’une facture
        client/fournisseur déclenche un e-mail à l’adresse de votre compte
        administrateur principal. L’envoi utilise Gmail / Google Workspace.
      </p>
      <p role="status">
        {configuration.isLoading
          ? "Vérification des paramètres d’envoi…"
          : configuration.error
            ? "Les paramètres ne peuvent pas être vérifiés actuellement."
            : configuration.data?.configured
              ? "Paramètres Gmail configurés sur cet environnement. Le résultat de chaque envoi est indiqué sur le document."
              : "La connexion Gmail n’est pas configurée ou ses paramètres sont invalides sur cet environnement."}
      </p>
      <p>
        Le message contient la référence, l’auteur, la date et un lien privé
        vers le dossier, sans montant ni pièce jointe. L’e-mail ne confirme pas
        le document : votre décision reste obligatoire dans AKW.
      </p>
      <p>
        Si l’envoi échoue, le document reste à valider. Le bouton « Reprendre
        l’e-mail » sur le document permet de réessayer, sans nouvelle
        soumission. Une acceptation par Gmail ne prouve pas la réception ; un
        résultat incertain peut nécessiter de vérifier votre boîte avant de
        reprendre.
      </p>
      <p>
        Si le mot de passe de la messagerie Google est changé, Google peut
        révoquer le mot de passe d’application. Les paramètres d’envoi doivent
        alors être remplacés par une saisie protégée ; ne les renseignez jamais
        dans les notes des documents.
      </p>
    </section>
  );
}
