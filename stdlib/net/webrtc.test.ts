/**
 * Loopback tests for `ttunlov:net/webrtc` covering single-port ICE-lite peer connections,
 * data channel text/binary round-trips, `publicIP` metadata, and bind/signaling errors.
 */
import { RTCBindError, RTCSignalingError, serve } from "ttunlov:net/webrtc";
import { assertRejects, expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("ttunlov:net/webrtc", () => {
  test("establishes a single-port ICE-lite connection and echoes data channel messages", async () => {
    const serverPeerPromise = Promise.withResolvers<RTCPeerConnection>();

    await using server = await serve({
      hostname: "127.0.0.1",
      port: 0,
      publicIP: "127.0.0.1",
      onPeer(peer: RTCPeerConnection): void {
        serverPeerPromise.resolve(peer);
        peer.addEventListener("datachannel", (event: RTCDataChannelEvent) => {
          const channel = event.channel;
          channel.addEventListener("message", (messageEvent: MessageEvent<unknown>) => {
            if (typeof messageEvent.data === "string") {
              channel.send(`rtc-echo:${messageEvent.data}`);
            } else if (messageEvent.data instanceof ArrayBuffer) {
              channel.send(messageEvent.data);
            }
          });
        });
      },
    });

    expect(server.hostname).toBe("127.0.0.1");
    expect(server.port).toBeGreaterThan(0);
    expect(server.publicIP).toBe("127.0.0.1");

    const clientPeer = new RTCPeerConnection();
    const clientChannel = clientPeer.createDataChannel("echo");
    const openPromise = Promise.withResolvers<void>();
    const textReplyPromise = Promise.withResolvers<string>();
    const binaryReplyPromise = Promise.withResolvers<Uint8Array>();

    clientChannel.addEventListener("open", () => {
      openPromise.resolve();
    });
    clientChannel.addEventListener("message", (messageEvent: MessageEvent<unknown>) => {
      if (typeof messageEvent.data === "string") {
        textReplyPromise.resolve(messageEvent.data);
      } else if (messageEvent.data instanceof ArrayBuffer) {
        binaryReplyPromise.resolve(new Uint8Array(messageEvent.data));
      }
    });

    const iceGatheringComplete = Promise.withResolvers<void>();
    clientPeer.addEventListener("icecandidate", (event: RTCPeerConnectionIceEvent) => {
      if (event.candidate === null) {
        iceGatheringComplete.resolve();
      }
    });

    try {
      const offer = await clientPeer.createOffer();
      await clientPeer.setLocalDescription(offer);
      await iceGatheringComplete.promise;

      const localOffer = clientPeer.localDescription;
      expect(localOffer).not.toBeNull();
      if (localOffer === null) {
        return;
      }

      const answer = await server.acceptOffer({
        type: localOffer.type,
        sdp: localOffer.sdp,
      });
      expect(answer.type).toBe("answer");
      await clientPeer.setRemoteDescription(answer);

      await openPromise.promise;
      const serverPeer = await serverPeerPromise.promise;
      expect(serverPeer.connectionState).not.toBe("failed");

      clientChannel.send("ping");
      expect(await textReplyPromise.promise).toBe("rtc-echo:ping");

      clientChannel.send(new Uint8Array([10, 20, 30, 40]));
      expect(Array.from(await binaryReplyPromise.promise)).toEqual([10, 20, 30, 40]);
    } finally {
      clientChannel.close();
      clientPeer.close();
    }
  });

  test("rejects invalid SDP offers with RTCSignalingError", async () => {
    await using server = await serve({
      hostname: "127.0.0.1",
      onPeer(): void {},
    });

    await assertRejects(() => server.acceptOffer({ type: "answer", sdp: "" }), RTCSignalingError);
    await assertRejects(
      () => server.acceptOffer({ type: "offer", sdp: "not-a-valid-sdp" }),
      RTCSignalingError,
    );
  });

  test("rejects duplicate UDP bind with RTCBindError", async () => {
    await using firstServer = await serve({
      hostname: "127.0.0.1",
      onPeer(): void {},
    });

    await assertRejects(
      () =>
        serve({
          hostname: "127.0.0.1",
          port: firstServer.port,
          onPeer(): void {},
        }),
      RTCBindError,
    );
  });
});
