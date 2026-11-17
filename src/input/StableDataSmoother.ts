export interface landmarkData {
    x: number
    y: number
    z: number
    visibility: number
}

export interface handData {
    x: number
    y: number
    z: number
}

// ========== 姿态平滑器（保留 visibility，逻辑不变） ==========
export class StableDataPoseSmoother {
    private readonly factor: number
    private preData: landmarkData[] | null = null

    constructor(factor: number = 0.6) {
        this.factor = factor
    }

    private copyLandmark(item: landmarkData): landmarkData {
        return {
            x: item.x,
            y: item.y,
            z: item.z,
            visibility: item.visibility,
        }
    }

    smooth(data: landmarkData[]): landmarkData[] | null {
        if (!data || !Array.isArray(data) || data.length === 0) {
            return null
        }

        if (!this.preData) {
            this.preData = data.map(item => this.copyLandmark(item))
            return this.preData.map(item => this.copyLandmark(item))
        }

        const output: landmarkData[] = []
        for (let i = 0; i < data.length; i++) {
            const cur = data[i]
            const pre = this.preData[i]
            const out = this.copyLandmark(pre)

            if (cur.visibility > 0.5) {
                out.x = pre.x * this.factor + cur.x * (1 - this.factor)
                out.y = pre.y * this.factor + cur.y * (1 - this.factor)
                out.z = pre.z * this.factor + cur.z * (1 - this.factor)
                out.visibility = cur.visibility
            } else {
                out.visibility = 0.0
            }
            output.push(out)
        }

        this.preData = output
        return output
    }
}

// ========== 手部平滑器（内部自动吃掉 visibility） ==========
export class StableDataHandSmoother {
    private readonly factor: number
    private preData: handData[] | null = null

    constructor(factor: number = 0.6) {
        this.factor = factor
    }

    // 内部工具：只提取纯坐标，彻底丢弃冗余字段
    private toPureHand(item: { x: number; y: number; z: number }): handData {
        return { x: item.x, y: item.y, z: item.z }
    }

    // 输入：兼容所有带 x/y/z 的点（MediaPipe 原始数据直接喂）
    // 输出：纯净 handData，无 visibility
    smooth(data: { x: number; y: number; z: number }[]): handData[] | null {
        if (!data || !Array.isArray(data) || data.length === 0) {
            return null
        }

        if (!this.preData) {
            this.preData = data.map(item => this.toPureHand(item))
            return this.preData.map(item => this.toPureHand(item))
        }

        const output: handData[] = []
        for (let i = 0; i < data.length; i++) {
            const cur = data[i]
            const pre = this.preData[i]
            const out = this.toPureHand(pre)

            out.x = pre.x * this.factor + cur.x * (1 - this.factor)
            out.y = pre.y * this.factor + cur.y * (1 - this.factor)
            out.z = pre.z * this.factor + cur.z * (1 - this.factor)

            output.push(out)
        }

        this.preData = output
        return output
    }
}
