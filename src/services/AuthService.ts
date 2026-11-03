import jwt from 'jsonwebtoken';
import { User } from '../models/User';
import { JwtPayload, ApiResponse } from '../types';
import { LoginAttempt } from '../models/LoginAttempt';
import { Op } from 'sequelize';

const MAX_TENTATIVES = 5;
const DUREE_BLOCAGE_MS = 30 * 60 * 1000; // 30 minutes

export class AuthService {

  // Change "identifiant" en "nom"
  async login(nom: string, motDePasse: string): Promise<{
    success: boolean;
    message?: string;
    bloque?: boolean;
    minutesRestantes?: number;
    tentativesRestantes?: number;
    data?: { token: string; utilisateur: any };
  }> {
  // Vérifier si l'utilisateur existe
  const user = await User.findOne({ 
    where: { nom: nom, actif: true }
  });
  
  if (!user) {
    return { 
      success: false, 
      message: 'Identifiant incorrect'  // ← Message spécifique
    };
  }

  console.log('✅ Utilisateur trouvé:', user.nom);
  //console.log('🔑 Hash stocké:', user.mot_de_passe);
  //console.log('🔑 Hash attendu:', '$2a$12$LQv3c1yqBWVHxkd0LHAkCOYz6TtxMQJqhN8/LewY5GyFkR0NtVnUu');
  //console.log('Mot de passe reçu :', motDePasse);
//console.log('Hash en base :', user.mot_de_passe);


  // Protection contre le devinage du mot de passe : après MAX_TENTATIVES
  // échecs, le compte est bloqué pendant DUREE_BLOCAGE_MS. Le blocage est
  // vérifié AVANT le mot de passe, donc même le bon mot de passe est refusé
  // pendant la durée du blocage.
  const [tentative] = await LoginAttempt.findOrCreate({
    where: { user_id: user.id },
    defaults: { user_id: user.id, tentatives: 0, bloque_jusqua: null }
  });

  const maintenant = new Date();
  if (tentative.bloque_jusqua && tentative.bloque_jusqua > maintenant) {
    return {
      success: false,
      bloque: true,
      minutesRestantes: Math.ceil((tentative.bloque_jusqua.getTime() - maintenant.getTime()) / 60000),
      message: 'Compte bloqué'
    };
  }
  if (tentative.bloque_jusqua) {
    // Blocage terminé : on repart de zéro.
    await tentative.update({ tentatives: 0, bloque_jusqua: null });
  }

  const valid = await user.verifierMotDePasse(motDePasse);
  //console.log('Résultat bcrypt.compare :', valid);
  if (!valid) {
    // increment() = UPDATE atomique : des essais simultanés ne peuvent pas
    // s'écraser et dépasser la limite sans être comptés.
    await tentative.increment('tentatives');
    await tentative.reload();

    if (tentative.tentatives >= MAX_TENTATIVES) {
      await tentative.update({ bloque_jusqua: new Date(Date.now() + DUREE_BLOCAGE_MS) });
      return {
        success: false,
        bloque: true,
        minutesRestantes: Math.ceil(DUREE_BLOCAGE_MS / 60000),
        message: 'Compte bloqué'
      };
    }

    return {
      success: false,
      tentativesRestantes: MAX_TENTATIVES - tentative.tentatives,
      message: 'Mot de passe incorrect'  // ← Message spécifique
    };
  }

  // Connexion réussie : on efface les échecs précédents.
  if (tentative.tentatives > 0) {
    await tentative.update({ tentatives: 0, bloque_jusqua: null });
  }
    const payload: JwtPayload = { userId: user.id, role: user.role };
    const token = jwt.sign(payload, process.env.JWT_SECRET!, { 
      expiresIn: '7d'
    });
    
    
    return {
      success: true,
      data: { token, utilisateur: user.toJSON() }
    };
  }

  async getProfile(userId: string): Promise<ApiResponse<Partial<User>>> {
    const user = await User.findByPk(userId);
    if (!user) {
      return { success: false, message: 'Utilisateur non trouvé' };
    }
    return { success: true, data: user.toJSON() };
  }

  async changerMotDePasse(userId: string, ancien: string, nouveau: string): Promise<ApiResponse> {
    const user = await User.findByPk(userId);
    if (!user) {
      return { success: false, message: 'Utilisateur non trouvé' };
    }

    const valid = await user.verifierMotDePasse(ancien);
    if (!valid) {
      return { success: false, message: 'Mot de passe actuel incorrect' };
    }

    user.mot_de_passe = nouveau;
    await user.save();

    return { success: true, message: 'Mot de passe modifié avec succès' };
  }
}