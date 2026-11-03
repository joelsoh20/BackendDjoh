import { Request, Response } from 'express';
import { BaseController } from './BaseController';
import { Database } from '../config/database';
import { QueryTypes } from 'sequelize';

// Date locale au format YYYY-MM-DD (toISOString décalerait d'un jour selon
// le fuseau du serveur). Les bornes de période sont "début inclus, fin
// EXCLUE" (1er du mois suivant) : date_statut_livree est un horodatage, un
// BETWEEN sur des dates nues ignorerait tout le dernier jour du mois.
const jour = (d: Date): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export class StatsController extends BaseController {

  getClassement = async (req: Request, res: Response): Promise<void> => {
    try {
      const maintenant = new Date();
      const debutMois = new Date(maintenant.getFullYear(), maintenant.getMonth(), 1);
      const debutMoisPrecedent = new Date(maintenant.getFullYear(), maintenant.getMonth() - 1, 1);
      const debutMoisSuivant = new Date(maintenant.getFullYear(), maintenant.getMonth() + 1, 1);
      const sequelize = Database.getInstance();

      // Important : les lignes de produits sont pré-agrégées par commande
      // AVANT d'être jointes aux commerciaux, sinon la commission (qui vit
      // sur la commande, pas sur chaque ligne) serait comptée une fois par
      // produit de la commande au lieu d'une seule fois.
      const requeteClassement = `
        SELECT u.id, u.nom,
          COUNT(c.id)::int as nb_commandes,
          COALESCE(SUM(cl.produits_vendus), 0)::int as produits_vendus,
          COALESCE(SUM(cl.total_ventes), 0)::decimal as total_ventes,
          COALESCE(SUM(c.commission_commercial), 0)::decimal as total_commissions
        FROM users u
        LEFT JOIN commandes c ON c.commercial_id = u.id
          AND c.statut = 'livree_payee'
          AND c.date_statut_livree >= :debut AND c.date_statut_livree < :fin
        LEFT JOIN (
          SELECT commande_id,
                 SUM(quantite) as produits_vendus,
                 SUM(prix_unitaire_reel * quantite) as total_ventes
          FROM commande_lignes
          GROUP BY commande_id
        ) cl ON cl.commande_id = c.id
        WHERE u.role = 'commercial' AND u.actif = true
        GROUP BY u.id, u.nom
        ORDER BY nb_commandes DESC, total_ventes DESC
      `;

      const classementMois = await sequelize.query(requeteClassement, {
        replacements: {
          debut: jour(debutMois),
          fin: jour(debutMoisSuivant)
        },
        type: QueryTypes.SELECT
      });

      //console.log('[getClassement] mois:', JSON.stringify(classementMois));

      const classementMoisPrecedent = await sequelize.query(requeteClassement, {
        replacements: {
          debut: jour(debutMoisPrecedent),
          fin: jour(debutMois)
        },
        type: QueryTypes.SELECT
      });

      this.success(res, {
        mois: classementMois,
        moisPrecedent: classementMoisPrecedent,
      });
    } catch (err: any) {
      //console.error('Erreur classement:', err.message);
      this.error(res, 'Erreur');
    }
  };

  getStatsCommercial = async (req: Request, res: Response): Promise<void> => {
    try {
      const { commercialId } = req.params;
      const maintenant = new Date();
      const debutMois = new Date(maintenant.getFullYear(), maintenant.getMonth(), 1);
      const debutMoisPrecedent = new Date(maintenant.getFullYear(), maintenant.getMonth() - 1, 1);
      const debutMoisSuivant = new Date(maintenant.getFullYear(), maintenant.getMonth() + 1, 1);
      const debut6Mois = new Date(maintenant.getFullYear(), maintenant.getMonth() - 5, 1);
      const sequelize = Database.getInstance();

      const getStats = async (debut: Date, fin: Date) => {
        // Deux notions de "période" bien distinctes :
        // - date_creation : uniquement les commandes en attente/annulées
        //   (pas de date de livraison), qui suivent la soumission.
        // - date_statut_livree : "nb_commandes", ventes, produits et
        //   commissions — une commande ne COMPTE que lorsqu'elle est
        //   livrée et payée, dans le mois de sa livraison, comme dans le
        //   classement.
        // Même précaution que partout ailleurs : lignes pré-agrégées par
        // commande avant jointure, pour ne pas dupliquer commission_commercial.
        const rows = await sequelize.query(`
          SELECT
            COUNT(CASE WHEN c.statut = 'livree_payee' AND c.date_statut_livree >= :debut AND c.date_statut_livree < :fin THEN 1 END)::int as nb_commandes,
            COALESCE(SUM(CASE WHEN c.statut = 'livree_payee' AND c.date_statut_livree >= :debut AND c.date_statut_livree < :fin
              THEN cl.produits_vendus ELSE 0 END), 0)::int as produits_vendus,
            COALESCE(SUM(CASE WHEN c.statut = 'livree_payee' AND c.date_statut_livree >= :debut AND c.date_statut_livree < :fin
              THEN cl.total_ventes ELSE 0 END), 0)::decimal as total_ventes,
            COALESCE(SUM(CASE WHEN c.statut = 'livree_payee' AND c.date_statut_livree >= :debut AND c.date_statut_livree < :fin
              THEN c.commission_commercial ELSE 0 END), 0)::decimal as total_commissions,
            COUNT(CASE WHEN c.statut = 'recue' AND c.date_creation >= :debut AND c.date_creation < :fin THEN 1 END)::int as en_attente,
            COUNT(CASE WHEN c.statut = 'annulee' AND c.date_creation >= :debut AND c.date_creation < :fin THEN 1 END)::int as annulees
          FROM commandes c
          LEFT JOIN (
            SELECT commande_id,
                   SUM(quantite) as produits_vendus,
                   SUM(prix_unitaire_reel * quantite) as total_ventes
            FROM commande_lignes
            GROUP BY commande_id
          ) cl ON cl.commande_id = c.id
          WHERE c.commercial_id = :commercialId
            AND (c.date_creation >= :debut AND c.date_creation < :fin OR c.date_statut_livree >= :debut AND c.date_statut_livree < :fin)
        `, {
          replacements: {
            commercialId,
            debut: jour(debut),
            fin: jour(fin)
          },
          type: QueryTypes.SELECT
        });
        return (rows as any[])[0];
      };

      const [statsMois, statsMoisPrecedent, stats6Mois] = await Promise.all([
        getStats(debutMois, debutMoisSuivant),
        getStats(debutMoisPrecedent, debutMois),
        getStats(debut6Mois, debutMoisSuivant),
      ]);

      const evolution = [];
      for (let i = 5; i >= 0; i--) {
        const debut = new Date(maintenant.getFullYear(), maintenant.getMonth() - i, 1);
        const fin = new Date(maintenant.getFullYear(), maintenant.getMonth() - i + 1, 1);
        const stats = await getStats(debut, fin);
        evolution.push({
          mois: debut.toLocaleDateString('fr-FR', { month: 'short', year: 'numeric' }),
          nb_commandes: (stats as any)?.nb_commandes || 0,
          produits_vendus: (stats as any)?.produits_vendus || 0,
          total_ventes: (stats as any)?.total_ventes || 0,
          total_commissions: (stats as any)?.total_commissions || 0,
        });
      }

      // Produits vendus par mois (commandes livrées et payées), sur les
      // 6 derniers mois glissants incluant le mois courant. Un mois sans
      // vente renvoie une liste vide pour que l'écran puisse l'afficher.
      const debutPeriodeProduits = new Date(maintenant.getFullYear(), maintenant.getMonth() - 5, 1);
      const cleMois = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      const formatDate = (d: Date) => cleMois(d) + '-01';

      const lignesProduits = await sequelize.query(`
        SELECT to_char(date_trunc('month', c.date_statut_livree), 'YYYY-MM') as cle_mois,
               p.id as product_id,
               p.nom,
               SUM(cl.quantite)::int as quantite,
               COALESCE(SUM(cl.prix_unitaire_reel * cl.quantite), 0)::decimal as total_ventes
        FROM commandes c
        JOIN commande_lignes cl ON cl.commande_id = c.id
        JOIN products p ON p.id = cl.product_id
        WHERE c.commercial_id = :commercialId
          AND c.statut = 'livree_payee'
          AND c.date_statut_livree >= :debut
          AND c.date_statut_livree < :fin
        GROUP BY cle_mois, p.id, p.nom
        ORDER BY cle_mois, quantite DESC, p.nom
      `, {
        replacements: {
          commercialId,
          debut: formatDate(debutPeriodeProduits),
          fin: formatDate(debutMoisSuivant)
        },
        type: QueryTypes.SELECT
      }) as any[];

      const produitsParMois = [];
      for (let i = 5; i >= 0; i--) {
        const debut = new Date(maintenant.getFullYear(), maintenant.getMonth() - i, 1);
        const cle = cleMois(debut);
        const produits = lignesProduits
          .filter(l => l.cle_mois === cle)
          .map(l => ({
            product_id: l.product_id,
            nom: l.nom,
            quantite: l.quantite,
            total_ventes: l.total_ventes,
          }));
        produitsParMois.push({
          mois: debut.toLocaleDateString('fr-FR', { month: 'short', year: 'numeric' }),
          cle_mois: cle,
          produits,
        });
      }

      this.success(res, {
        mois: statsMois,
        moisPrecedent: statsMoisPrecedent,
        sixMois: stats6Mois,
        evolution,
        produitsParMois,
      });
    } catch (err: any) {
      console.error('Erreur stats commercial:', err.message);
      this.error(res, 'Erreur');
    }
  };
}
