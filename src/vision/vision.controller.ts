import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Ip,
  Post,
  UploadedFile,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import {
  FileFieldsInterceptor,
  FileInterceptor,
} from '@nestjs/platform-express';
import {
  ApiBody,
  ApiConsumes,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import {
  DecodeSubjectMaskDto,
  VisionDecodeResponseDto,
  VisionEncodeResponseDto,
  VisionInpaintResponseDto,
  VisionWarmupResponseDto,
} from './dto/subject-mask.dto';
import { type UploadedVisionImage, VisionService } from './vision.service';

@ApiTags('Vision (Subject Mask AI)')
@Controller('vision')
export class VisionController {
  constructor(private readonly visionService: VisionService) {}

  @Post('warmup')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Warm up the Modal.com GPU vision container (BiRefNet + SAM 2.1)',
  })
  @ApiOkResponse({ type: VisionWarmupResponseDto })
  async warmup(@Ip() clientIp: string): Promise<VisionWarmupResponseDto> {
    return this.visionService.warmup(clientIp);
  }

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

  @Post('subject-mask/encode')
  @HttpCode(HttpStatus.OK)
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 4 * 1024 * 1024 },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        file: {
          type: 'string',
          format: 'binary',
          description: 'Clean preview image (JPEG, PNG, or WebP, max 4 MB)',
        },
        options: {
          type: 'string',
          description:
            'Optional JSON string: { restorePoints?, useAutoMaskBase?, preferWholeObject? }',
        },
      },
      required: ['file'],
    },
  })
  @ApiOperation({
    summary:
      'Encode an image with BiRefNet + SAM 2.1 and return an 8-bit grayscale PNG mask',
  })
  @ApiOkResponse({ type: VisionEncodeResponseDto })
  async encodeSubjectMask(
    @UploadedFile() file: UploadedVisionImage | undefined,
    @Body('options') options: string | undefined,
    @Ip() clientIp: string,
  ): Promise<VisionEncodeResponseDto> {
    return this.visionService.encodeSubjectMask(file, options, clientIp);
  }

  @Post('subject-mask/decode')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Refine an encoded subject mask using SAM 2.1 positive/negative points',
  })
  @ApiOkResponse({ type: VisionDecodeResponseDto })
  async decodeSubjectMask(
    @Body() dto: DecodeSubjectMaskDto,
    @Ip() clientIp: string,
  ): Promise<VisionDecodeResponseDto> {
    return this.visionService.decodeSubjectMask(dto, clientIp);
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
            'Optional JSON string: { mode?: "fast" | "generative", dilatePx?, featherPx?, prompt? }',
        },
      },
      required: ['image', 'mask'],
    },
  })
  @ApiOperation({
    summary:
      'Remove unwanted objects using LaMa (fast) or FLUX.1 Fill (generative) and return a lossless RGBA feather patch',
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
