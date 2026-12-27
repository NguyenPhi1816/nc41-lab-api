import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Ip,
  Post,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import { FileFieldsInterceptor } from '@nestjs/platform-express';
import {
  ApiBody,
  ApiConsumes,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import {
  VisionInpaintResponseDto,
  VisionWarmupResponseDto,
} from './dto/subject-mask.dto';
import { type UploadedVisionImage, VisionService } from './vision.service';

@ApiTags('Vision (Object Removal AI)')
@Controller('vision')
export class VisionController {
  constructor(private readonly visionService: VisionService) {}

  @Post('inpaint/warmup')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Warm up the dedicated Modal.com FLUX.1 Fill GPU container (generative object removal)',
  })
  @ApiOkResponse({ type: VisionWarmupResponseDto })
  async warmupFluxFill(
    @Ip() clientIp: string,
  ): Promise<VisionWarmupResponseDto> {
    return this.visionService.warmupFluxFill(clientIp);
  }

  @Post('inpaint')
  @HttpCode(HttpStatus.OK)
  @UseInterceptors(
    FileFieldsInterceptor(
      [
        { name: 'image', maxCount: 1 },
        { name: 'mask', maxCount: 1 },
      ],
      {
        limits: { fileSize: 4 * 1024 * 1024 },
      },
    ),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        image: {
          type: 'string',
          format: 'binary',
          description:
            'Clean ungraded source image (JPEG, PNG, or WebP, max 4 MB)',
        },
        mask: {
          type: 'string',
          format: 'binary',
          description:
            '8-bit grayscale PNG removal mask (white = remove, max 4 MB)',
        },
        options: {
          type: 'string',
          description:
            'Optional JSON string: { mode?: "generative", dilatePx?, featherPx?, prompt? }',
        },
      },
      required: ['image', 'mask'],
    },
  })
  @ApiOperation({
    summary:
      'Remove unwanted objects using FLUX.1 Fill (generative) and return a lossless RGBA feather patch',
  })
  @ApiOkResponse({ type: VisionInpaintResponseDto })
  async inpaintObject(
    @UploadedFiles()
    files:
      | {
          image?: UploadedVisionImage[];
          mask?: UploadedVisionImage[];
        }
      | undefined,
    @Body('options') options: string | undefined,
    @Ip() clientIp: string,
  ): Promise<VisionInpaintResponseDto> {
    return this.visionService.inpaintObject(
      files?.image?.[0],
      files?.mask?.[0],
      options,
      clientIp,
    );
  }
}
