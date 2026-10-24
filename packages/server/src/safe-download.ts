import { lookup } from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import ipaddr from "ipaddr.js";
import { CodeError } from "@killer-sb/domain/code";
export function isPublicAddress(address: string): boolean {
  try {
    const parsed = ipaddr.process(address);
    return (
      parsed.toString() !== "168.63.129.16" && parsed.range() === "unicast"
    );
  } catch {
    return false;
  }
}
/** Pin each hop's validated DNS address; never forward credentials or cookies. */
export async function downloadCodeImage(
  input: string,
  maxBytes = 5 * 1024 * 1024,
): Promise<Buffer> {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new CodeError("Неверная ссылка на изображение");
  }
  const signal = AbortSignal.timeout(8000);
  for (let redirects = 0; redirects < 4; redirects++) {
    if (
      !["http:", "https:"].includes(url.protocol) ||
      url.username ||
      url.password
    )
      throw new CodeError("Ожидается публичная ссылка http/https");
    const host = url.hostname.replace(/^\[|\]$/g, "");
    const addresses = ipaddr.isValid(host)
      ? [
          {
            address: host,
            family: ipaddr.parse(host).kind() === "ipv4" ? 4 : 6,
          },
        ]
      : await Promise.race([
          lookup(host, { all: true, verbatim: true }),
          new Promise<never>((_, reject) =>
            signal.addEventListener(
              "abort",
              () => reject(new CodeError("Истекло время загрузки")),
              { once: true },
            ),
          ),
        ]);
    if (!addresses.length || addresses.some((a) => !isPublicAddress(a.address)))
      throw new CodeError("Изображение должно находиться на публичном сервере");
    const response = await new Promise<http.IncomingMessage>(
      (resolve, reject) => {
        const request = (url.protocol === "https:" ? https : http).request(
          url,
          {
            method: "GET",
            signal,
            headers: {
              "User-Agent": "Flowbot-Image/1.0",
              Accept: "image/png,image/jpeg",
            },
            lookup: ((_: unknown, options: any, callback: any) => {
              const address = addresses[0];
              if (options?.all) callback(null, [address]);
              else callback(null, address.address, address.family);
            }) as any,
          },
          resolve,
        );
        request.on("error", reject);
        request.end();
      },
    );
    if (
      [301, 302, 303, 307, 308].includes(response.statusCode ?? 0) &&
      response.headers.location
    ) {
      response.destroy();
      url = new URL(response.headers.location, url);
      continue;
    }
    if (
      response.statusCode !== 200 ||
      Number(response.headers["content-length"] ?? 0) > maxBytes
    ) {
      response.destroy();
      throw new CodeError("Не удалось загрузить изображение до 5 МБ");
    }
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of response) {
      size += chunk.length;
      if (size > maxBytes) {
        response.destroy();
        throw new CodeError("Изображение больше 5 МБ");
      }
      chunks.push(Buffer.from(chunk));
    }
    return Buffer.concat(chunks);
  }
  throw new CodeError("Слишком много перенаправлений изображения");
}
