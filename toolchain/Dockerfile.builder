FROM docker.io/library/ubuntu:24.04

ENV DEBIAN_FRONTEND=noninteractive

RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    curl \
    cmake \
    ninja-build \
    clang \
    lld \
    llvm \
    python3 \
    xz-utils \
    zstd \
    binutils \
    && rm -rf /var/lib/apt/lists/*
