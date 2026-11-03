import { DataTypes, Model } from 'sequelize';
import { Database } from '../config/database';

const sequelize = Database.getInstance();

/**
 * Suivi des échecs de connexion par utilisateur, pour bloquer le compte
 * après trop de mauvais mots de passe (voir AuthService.login). Table à
 * part plutôt que des colonnes sur `users` : sync() la crée toute seule
 * au démarrage, sans migration sur la table existante.
 */
export class LoginAttempt extends Model {
  public user_id!: string;
  public tentatives!: number;
  public bloque_jusqua!: Date | null;
}

LoginAttempt.init({
  user_id: { type: DataTypes.UUID, primaryKey: true },
  tentatives: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
  bloque_jusqua: { type: DataTypes.DATE, allowNull: true }
}, {
  sequelize,
  tableName: 'login_attempts',
  timestamps: false
});
