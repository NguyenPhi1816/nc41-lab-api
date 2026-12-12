import { Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma, User } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { UserResponseDto } from './dto/user-response.dto';

export interface UpsertGoogleUserInput {
  googleId: string;
  email: string;
  displayName: string;
  avatarUrl: string | null;
}

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  async findByGoogleId(googleId: string): Promise<User | null> {
    return this.prisma.user.findUnique({
      where: { googleId },
    });
  }

  async findByEmail(email: string): Promise<User | null> {
    return this.prisma.user.findUnique({
      where: { email: email.trim().toLowerCase() },
    });
  }

  async findById(id: string): Promise<User | null> {
    return this.prisma.user.findUnique({
      where: { id },
    });
  }

  async findByIdOrThrow(id: string): Promise<User> {
    const user = await this.findById(id);
    if (!user) {
      throw new NotFoundException('User not found');
    }
    return user;
  }

  async upsertFromGoogle(input: UpsertGoogleUserInput): Promise<User> {
    const normalizedEmail = input.email.trim().toLowerCase();
    return this.prisma.user.upsert({
      where: { googleId: input.googleId },
      create: {
        googleId: input.googleId,
        email: normalizedEmail,
        displayName: input.displayName,
        avatarUrl: input.avatarUrl,
      },
      update: {
        email: normalizedEmail,
        avatarUrl: input.avatarUrl,
      },
    });
  }

  async update(id: string, data: Prisma.UserUpdateInput): Promise<User> {
    return this.prisma.user.update({
      where: { id },
      data,
    });
  }

  toResponseDto(user: User): UserResponseDto {
    return UserResponseDto.fromEntity(user);
  }
}
