import { Request, Response, NextFunction } from 'express';

const CLE_BENEFICE = /benefice/i;

/** Retire récursivement toute clé contenant « benefice » d'une valeur JSON. */
export const sansBenefices = (valeur: any): any => {
  if (Array.isArray(valeur)) return valeur.map(sansBenefices);
  if (valeur === null || typeof valeur !== 'object') return valeur;
  return Object.fromEntries(
    Object.entries(valeur)
      .filter(([cle]) => !CLE_BENEFICE.test(cle))
      .map(([cle, v]) => [cle, sansBenefices(v)])
  );
};

/**
 * Les bénéfices sont réservés à l'admin. On filtre à la sortie, pour toutes les
 * routes JSON, afin qu'un nouvel endpoint ne les expose pas par oubli.
 * `utilisateur` est posé par `auth` après ce middleware, d'où la lecture au
 * moment de la réponse.
 */
export const masquerBenefices = (req: Request, res: Response, next: NextFunction): void => {
  const envoyer = res.json.bind(res);
  res.json = (corps: any) => {
    if ((req as any).utilisateur?.role === 'admin' || corps === undefined) return envoyer(corps);
    // Aller-retour JSON : convertit les instances Sequelize en objets simples.
    return envoyer(sansBenefices(JSON.parse(JSON.stringify(corps))));
  };
  next();
};
