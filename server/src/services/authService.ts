import { prisma } from '../config/database';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { config } from '../config';
import { Prisma } from '@prisma/client';
import { logger } from '../config/logger';

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
}

export interface JWTPayload {
  id: string;
  name: string;
  email?: string;
  role: string;
  tokenVersion?: number;
}

export class AuthService {
  private readonly saltRounds = 12;

  async hashPassword(password: string): Promise<string> {
    return bcrypt.hash(password, this.saltRounds);
  }

  async verifyPassword(password: string, hash: string): Promise<boolean> {
    return bcrypt.compare(password, hash);
  }

  generateTokens(payload: JWTPayload): AuthTokens {
    const accessToken = jwt.sign(payload as object, config.jwtSecret, {
      expiresIn: 60 * 60 * 24 * 7,
      algorithm: 'HS256',
    });

    const refreshToken = jwt.sign(
      { ...payload, type: 'refresh', tokenVersion: payload.tokenVersion ?? 0 } as object,
      config.jwtRefreshSecret,
      { expiresIn: 60 * 60 * 24 * 30, algorithm: 'HS256' }
    );

    return { accessToken, refreshToken };
  }

  verifyAccessToken(token: string): JWTPayload | null {
    try {
      return jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] }) as JWTPayload;
    } catch {
      return null;
    }
  }

  verifyRefreshToken(token: string): (JWTPayload & { tokenVersion?: number }) | null {
    try {
      const decoded = jwt.verify(token, config.jwtRefreshSecret, { algorithms: ['HS256'] }) as JWTPayload & { type?: string; tokenVersion?: number };
      if (decoded.type !== 'refresh') return null;
      return decoded;
    } catch {
      return null;
    }
  }

  async register(data: { name: string; email?: string; password: string; role?: string }) {
    const passwordHash = await this.hashPassword(data.password);

    try {
      const user = await prisma.user.create({
        data: {
          name: data.name,
          email: data.email,
          passwordHash,
          role: 'user',
        },
      });

      const { passwordHash: _, ...userWithoutPassword } = user;
      const tokens = this.generateTokens({
        id: user.id,
        name: user.name,
        email: user.email || undefined,
        role: user.role,
        tokenVersion: user.tokenVersion,
      });

      return { user: userWithoutPassword, tokens };
    } catch (e: unknown) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new Error('المستخدم موجود بالفعل');
      }
      throw e;
    }
  }

  async login(name: string, password: string) {
    const user = await prisma.user.findUnique({ where: { name } });
    if (!user || !user.isActive) {
      throw new Error('بيانات الدخول غير صحيحة');
    }

    const valid = await this.verifyPassword(password, user.passwordHash);
    if (!valid) {
      throw new Error('بيانات الدخول غير صحيحة');
    }

    const { passwordHash: _, ...userWithoutPassword } = user;
    const tokens = this.generateTokens({
      id: user.id,
      name: user.name,
      email: user.email || undefined,
      role: user.role,
      tokenVersion: user.tokenVersion,
    });

    return { user: userWithoutPassword, tokens };
  }

  async refreshToken(refreshToken: string) {
    const decoded = this.verifyRefreshToken(refreshToken);
    if (!decoded) {
      throw new Error('توكن غير صالح');
    }

    const user = await prisma.user.findUnique({ where: { id: decoded.id } });
    if (!user || !user.isActive) {
      throw new Error('المستخدم غير موجود أو غير نشط');
    }

    // Verify tokenVersion matches — rejects stolen/old refresh tokens
    if (decoded.tokenVersion !== undefined && decoded.tokenVersion !== user.tokenVersion) {
      throw new Error('توكن غير صالح');
    }

    const tokens = this.generateTokens({
      id: user.id,
      name: user.name,
      email: user.email || undefined,
      role: user.role,
      tokenVersion: user.tokenVersion,
    });

    return tokens;
  }

  async getProfile(userId: string) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, name: true, email: true, role: true, isActive: true, createdAt: true },
    });
    return user;
  }

  async updateProfile(userId: string, data: { name?: string; email?: string; currentPassword?: string; newPassword?: string }) {
    const existing = await prisma.user.findUnique({ where: { id: userId } });
    if (!existing) throw new Error('المستخدم غير موجود');

    // Require current password for any profile change
    if (!data.currentPassword) throw new Error('كلمة المرور الحالية مطلوبة لأي تغيير');
    const valid = await this.verifyPassword(data.currentPassword, existing.passwordHash);
    // Prevent renaming the permanent system accounts
    if (data.name && ['admin', 'manager', 'user'].includes(existing.name.toLowerCase()) && data.name.toLowerCase() !== existing.name.toLowerCase()) {
      throw new Error('لا يمكن تغيير اسم المستخدم للحسابات الأساسية للنظام');
    }

    const updateData: Prisma.UserUpdateInput = {};

    if (data.name) updateData.name = data.name;
    if (data.email) updateData.email = data.email;

    if (data.newPassword) {
      updateData.passwordHash = await this.hashPassword(data.newPassword);
      // Increment tokenVersion to invalidate all existing refresh tokens
      updateData.tokenVersion = { increment: 1 };
    }

    const updated = await prisma.user.update({ where: { id: userId }, data: updateData });
    const { passwordHash: _ph, ...userWithoutPassword } = updated;
    return userWithoutPassword;
  }
}

export const authService = new AuthService();

export const DEFAULT_PERMANENT_USERS = [
  { name: 'admin', password: 'admin123', role: 'admin' as const },
  { name: 'manager', password: 'manager123', role: 'manager' as const },
  { name: 'user', password: 'user123', role: 'user' as const },
] as const;

export async function ensureDefaultUsers(): Promise<void> {
  try {
    for (const u of DEFAULT_PERMANENT_USERS) {
      const existing = await prisma.user.findUnique({ where: { name: u.name } });
      if (!existing) {
        const passwordHash = await bcrypt.hash(u.password, 12);
        await prisma.user.create({
          data: {
            name: u.name,
            passwordHash,
            role: u.role,
            isActive: true,
          },
        });
        logger.info(`[AUTH] Permanent system user ensured: ${u.name}`);
      }
    }
  } catch (err) {
    logger.error('[AUTH] Failed to ensure default users:', err);
  }
}

