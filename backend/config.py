"""
配置模块：股票池、大盘指数、数据源参数、环境变量加载与交易规则常量。
"""
import os
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"
CACHE_DIR = DATA_DIR / "cache"
PUBLIC_DIR = BASE_DIR / "public"


def load_dotenv(env_path: Path) -> None:
    """轻量加载 .env 文件（不依赖第三方库）。"""
    if not env_path.exists():
        return
    for raw_line in env_path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, val = line.split("=", 1)
        key = key.strip()
        val = val.strip().strip('"').strip("'")
        if key and key not in os.environ:
            os.environ[key] = val


load_dotenv(BASE_DIR / ".env")

HOST = os.environ.get("HOST", "127.0.0.1")
PORT = int(os.environ.get("PORT", "8765"))

DATA_SOURCE = os.environ.get("DATA_SOURCE", "baostock").lower()
TUSHARE_TOKEN = os.environ.get("TUSHARE_TOKEN", "").strip()

RATE_LIMIT_DELAY_SEC = float(os.environ.get("RATE_LIMIT_DELAY_SEC", "0.6"))
MAX_RETRIES = int(os.environ.get("MAX_RETRIES", "3"))
RETRY_BACKOFF_SEC = float(os.environ.get("RETRY_BACKOFF_SEC", "1.5"))

DAILY_YEARS = int(os.environ.get("DAILY_YEARS", "5"))
INTRADAY_RECENT_DAYS = int(os.environ.get("INTRADAY_RECENT_DAYS", "160"))

# 大盘基准指数
BENCHMARK_INDICES = [
    {
        "code": "sh.000001",
        "symbol": "000001.SH",
        "name": "上证指数",
        "market": "沪市指数",
        "description": "上海证券交易所综合股价指数，反映沪市整体走势",
    },
]

# 第一版内置 12 只代表性 A 股（涵盖沪深主板、创业板、科创板及多行业）
STOCK_POOL = [
    {
        "code": "sh.600519",
        "symbol": "600519.SH",
        "name": "贵州茅台",
        "board": "沪市主板",
        "industry": "白酒消费",
        "limitPct": 0.10,
        "lotSize": 100,
        "description": "A股白酒核心龙头，机构重仓标杆，波动相对稳健。",
    },
    {
        "code": "sz.300750",
        "symbol": "300750.SZ",
        "name": "宁德时代",
        "board": "创业板",
        "industry": "新能源电池",
        "limitPct": 0.20,
        "lotSize": 100,
        "description": "全球动力电池龙头，20cm 涨跌幅，弹性大、题材催化多。",
    },
    {
        "code": "sz.002594",
        "symbol": "002594.SZ",
        "name": "比亚迪",
        "board": "深市主板",
        "industry": "新能源汽车",
        "limitPct": 0.10,
        "lotSize": 100,
        "description": "新能源汽车整车与电池一体化龙头，销量月报驱动明显。",
    },
    {
        "code": "sh.601318",
        "symbol": "601318.SH",
        "name": "中国平安",
        "board": "沪市主板",
        "industry": "非银金融",
        "limitPct": 0.10,
        "lotSize": 100,
        "description": "综合金融与保险权重股，与宏观利率、地产及大盘高度联动。",
    },
    {
        "code": "sh.600036",
        "symbol": "600036.SH",
        "name": "招商银行",
        "board": "沪市主板",
        "industry": "银行",
        "limitPct": 0.10,
        "lotSize": 100,
        "description": "零售银行标杆，兼具高股息防守属性与顺周期弹性。",
    },
    {
        "code": "sz.000858",
        "symbol": "000858.SZ",
        "name": "五粮液",
        "board": "深市主板",
        "industry": "白酒消费",
        "limitPct": 0.10,
        "lotSize": 100,
        "description": "浓香型白酒龙头，受消费复苏预期与渠道批价影响显著。",
    },
    {
        "code": "sh.601899",
        "symbol": "601899.SH",
        "name": "紫金矿业",
        "board": "沪市主板",
        "industry": "有色金属",
        "limitPct": 0.10,
        "lotSize": 100,
        "description": "全球铜金矿业龙头，强资源周期属性，紧跟国际金铜价格。",
    },
    {
        "code": "sz.000333",
        "symbol": "000333.SZ",
        "name": "美的集团",
        "board": "深市主板",
        "industry": "家电制造",
        "limitPct": 0.10,
        "lotSize": 100,
        "description": "白电出海与智能制造龙头，业绩稳健、分红率高。",
    },
    {
        "code": "sh.600276",
        "symbol": "600276.SH",
        "name": "恒瑞医药",
        "board": "沪市主板",
        "industry": "创新医药",
        "limitPct": 0.10,
        "lotSize": 100,
        "description": "国内创新药龙头，受集采政策、BD出海与临床进展催化。",
    },
    {
        "code": "sh.688981",
        "symbol": "688981.SH",
        "name": "中芯国际",
        "board": "科创板",
        "industry": "半导体",
        "limitPct": 0.20,
        "lotSize": 200,
        "description": "中国大陆晶圆代工龙头，科创板 20cm 涨跌幅，国产替代核心标的。",
    },
    {
        "code": "sz.300059",
        "symbol": "300059.SZ",
        "name": "东方财富",
        "board": "创业板",
        "industry": "互联网券商",
        "limitPct": 0.20,
        "lotSize": 100,
        "description": "A股成交额风向标与牛市旗手，20cm 涨跌幅，情绪放大器。",
    },
    {
        "code": "sh.600900",
        "symbol": "600900.SH",
        "name": "长江电力",
        "board": "沪市主板",
        "industry": "公用事业",
        "limitPct": 0.10,
        "lotSize": 100,
        "description": "全球最大水电上市公司，高股息红利资产代表，弱市防守性强。",
    },
    # ===== 新增 5 只百亿级中小盘活跃标的 =====
    {
        "code": "sz.300229",
        "symbol": "300229.SZ",
        "name": "拓尔思",
        "board": "创业板",
        "capTier": "百亿小票",
        "industry": "AI软件/数据要素",
        "limitPct": 0.20,
        "lotSize": 100,
        "description": "市值约百亿级，AI大模型与政务数据要素活跃小票，20cm 高弹性。",
    },
    {
        "code": "sh.603662",
        "symbol": "603662.SH",
        "name": "柯力传感",
        "board": "沪市主板",
        "capTier": "百亿小票",
        "industry": "机器人传感器",
        "limitPct": 0.10,
        "lotSize": 100,
        "description": "市值约百亿级，六维力传感器与工业物联网代表，机器人题材人气标的。",
    },
    {
        "code": "sz.002847",
        "symbol": "002847.SZ",
        "name": "盐津铺子",
        "board": "深市主板",
        "capTier": "百亿小票",
        "industry": "休闲零食",
        "limitPct": 0.10,
        "lotSize": 100,
        "description": "市值约百亿级，量贩零食渠道驱动的高成长消费中小盘标的。",
    },
    {
        "code": "sz.300456",
        "symbol": "300456.SZ",
        "name": "赛微电子",
        "board": "创业板",
        "capTier": "百亿小票",
        "industry": "半导体MEMS",
        "limitPct": 0.20,
        "lotSize": 100,
        "description": "市值约百亿级，MEMS 芯片晶圆代工小盘标的，20cm 波动剧烈。",
    },
    {
        "code": "sz.002151",
        "symbol": "002151.SZ",
        "name": "北斗星通",
        "board": "深市主板",
        "capTier": "百亿小票",
        "industry": "卫星导航/航天",
        "limitPct": 0.10,
        "lotSize": 100,
        "description": "市值约百亿级，北斗高精度芯片与商业航天/低空经济题材活跃股。",
    },
    # ===== 新增 5 只热门标的（含中国动力、哈药股份） =====
    {
        "code": "sh.600482",
        "symbol": "600482.SH",
        "name": "中国动力",
        "board": "沪市主板",
        "industry": "船舶动力/军工",
        "limitPct": 0.10,
        "lotSize": 100,
        "description": "中国船舶集团旗下动力平台，军民船用动力龙头，周期与央企重组题材兼备。",
    },
    {
        "code": "sh.600664",
        "symbol": "600664.SH",
        "name": "哈药股份",
        "board": "沪市主板",
        "capTier": "百亿小票",
        "industry": "医药/OTC消费",
        "limitPct": 0.10,
        "lotSize": 100,
        "description": "老牌知名医药与保健品企业，百亿级低价活跃医药标的，题材弹性强。",
    },
    {
        "code": "sz.002475",
        "symbol": "002475.SZ",
        "name": "立讯精密",
        "board": "深市主板",
        "industry": "消费电子/AI硬件",
        "limitPct": 0.10,
        "lotSize": 100,
        "description": "消费电子精密制造龙头，深度绑定果链与AI数据中心高速互联。",
    },
    {
        "code": "sh.601138",
        "symbol": "601138.SH",
        "name": "工业富联",
        "board": "沪市主板",
        "industry": "AI算力服务器",
        "limitPct": 0.10,
        "lotSize": 100,
        "description": "全球AI服务器代工与算力基础设施核心龙头，趋势与放量特征鲜明。",
    },
    {
        "code": "sz.300308",
        "symbol": "300308.SZ",
        "name": "中际旭创",
        "board": "创业板",
        "industry": "光模块/AI算力",
        "limitPct": 0.20,
        "lotSize": 100,
        "description": "全球高速光模块龙头，20cm AI算力人气风向标，波段趋势极强。",
    },
    # ===== 新增 10 只热门与经典 A 股（总数扩至 32 只） =====
    {
        "code": "sh.601012",
        "symbol": "601012.SH",
        "name": "隆基绿能",
        "board": "沪市主板",
        "industry": "光伏新能源",
        "limitPct": 0.10,
        "lotSize": 100,
        "description": "全球光伏组件与硅片龙头，强周期产能出清与反弹博弈代表。",
    },
    {
        "code": "sz.002230",
        "symbol": "002230.SZ",
        "name": "科大讯飞",
        "board": "深市主板",
        "industry": "人工智能/大模型",
        "limitPct": 0.10,
        "lotSize": 100,
        "description": "国内智能语音与星火大模型代表，AI应用题材核心人气股。",
    },
    {
        "code": "sh.600030",
        "symbol": "600030.SH",
        "name": "中信证券",
        "board": "沪市主板",
        "industry": "证券",
        "limitPct": 0.10,
        "lotSize": 100,
        "description": "国内券商行业一哥，大盘冲关与牛市情绪风向标。",
    },
    {
        "code": "sh.601857",
        "symbol": "601857.SH",
        "name": "中国石油",
        "board": "沪市主板",
        "industry": "石油石化/中特估",
        "limitPct": 0.10,
        "lotSize": 100,
        "description": "能源央企巨无霸，高股息中特估权重代表，与国际油价联动。",
    },
    {
        "code": "sz.000002",
        "symbol": "000002.SZ",
        "name": "万科A",
        "board": "深市主板",
        "industry": "房地产",
        "limitPct": 0.10,
        "lotSize": 100,
        "description": "房地产行业标杆，政策催化与周期博弈波动剧烈。",
    },
    {
        "code": "sh.600703",
        "symbol": "600703.SH",
        "name": "三安光电",
        "board": "沪市主板",
        "industry": "半导体/碳化硅",
        "limitPct": 0.10,
        "lotSize": 100,
        "description": "LED与第三代化合物半导体龙头，弹性大、周期特征鲜明。",
    },
    {
        "code": "sz.300015",
        "symbol": "300015.SZ",
        "name": "爱尔眼科",
        "board": "创业板",
        "industry": "医疗服务",
        "limitPct": 0.20,
        "lotSize": 100,
        "description": "连锁眼科医疗龙头，创业板 20cm 消费医疗成长代表。",
    },
    {
        "code": "sz.002049",
        "symbol": "002049.SZ",
        "name": "紫光国微",
        "board": "深市主板",
        "industry": "芯片设计",
        "limitPct": 0.10,
        "lotSize": 100,
        "description": "特种集成电路与安全芯片核心标的，国产芯片人气股。",
    },
    {
        "code": "sz.300124",
        "symbol": "300124.SZ",
        "name": "汇川技术",
        "board": "创业板",
        "industry": "工控/机器人",
        "limitPct": 0.20,
        "lotSize": 100,
        "description": "工业自动化与伺服系统龙头，20cm 智能制造与人形机器人核心股。",
    },
    {
        "code": "sh.603019",
        "symbol": "603019.SH",
        "name": "中科曙光",
        "board": "沪市主板",
        "industry": "算力服务器/信创",
        "limitPct": 0.10,
        "lotSize": 100,
        "description": "国产高端计算与智算中心龙头，信创与AI算力双题材核心。",
    },
    {
        "code": "sh.600150",
        "symbol": "600150.SH",
        "name": "中国船舶",
        "board": "沪市主板",
        "industry": "船舶制造/央企重组",
        "limitPct": 0.10,
        "lotSize": 100,
        "description": "全球造船行业龙头，兼具船舶大周期业绩爆发与“南北船”千亿央企重组经典战役。",
    },
]

STOCK_MAP = {s["code"]: s for s in STOCK_POOL}
INDEX_MAP = {i["code"]: i for i in BENCHMARK_INDICES}
